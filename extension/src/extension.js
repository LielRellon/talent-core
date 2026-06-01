// Talent Core VS Code extension entry. Thin client over the backend agent runtime.
// Owns: SSE subscription, fileDriver, terminalSink, approval routing. Webview is UI-only.
import * as vscode from "vscode";
import { SidebarProvider } from "./sidebar/SidebarProvider.js";
import { makeApi } from "./agent/api.js";
import { subscribeRun } from "./agent/stream.js";
import { reducer, initialState } from "./state/runState.js";
import { FileDriver } from "./editor/fileDriver.js";
import { TerminalSink } from "./editor/terminalSink.js";
import rosterJson from "./roster.json" with { type: "json" }; // resolved by esbuild bundle

let sidebar;
let api;
let subscription = null;
let state = initialState;
let fileDriver;
let terminalSink;
let workspacePathByRunId = new Map();

function cfg() {
  return vscode.workspace.getConfiguration("talentcore");
}

function rebuildApi() {
  api = makeApi(cfg().get("backendUrl"));
}

function dispatch(action) {
  state = reducer(state, action);
  sidebar?.post({ type: "state", payload: stateForView(state) });
}

function stateForView(s) {
  // Drop heavy bits if any in the future; the events array is fine.
  return s;
}

async function resolveWorkspaceFor(runId) {
  if (workspacePathByRunId.has(runId)) return workspacePathByRunId.get(runId);
  try {
    const r = await api.getRun(runId);
    // Backend's GET /runs/:id returns workspacePath for active runs; finished runs may not.
    // The fileDriver also accepts a fallback (worktrees dir convention) when needed.
    const ws = r.workspacePath || null;
    if (ws) workspacePathByRunId.set(runId, ws);
    return ws;
  } catch { return null; }
}

function routeEvent(event) {
  dispatch({ type: "EVENT", event });
  if (event.type === "tool_call" && event.data?.name === "write_file" && event.data.args?.path) {
    // We open the file AFTER the matching tool_result so disk has the bytes. Defer via .pending.
    fileDriver.queueWrite(state.runId, event.data.callId, event.data.args.path, event.data.args.content);
  }
  if (event.type === "tool_result" && event.data?.callId) {
    // Resolve a pending write OR print a run_command result.
    fileDriver.resolveQueued(event.data.callId, event.data.ok);
    terminalSink.maybePrintResult(event.data);
  }
  if (event.type === "tool_call" && event.data?.name === "run_command" && event.data.args?.command) {
    terminalSink.printCommand(event.data.callId, event.data.args.command);
  }
  if (event.type === "approval_request") {
    promptApproval(event.data);
  }
  if (event.type === "result") {
    if (state.runId) sidebar?.rememberRun({ runId: state.runId, endedAt: new Date().toISOString(), outcome: event.data.outcome });
    closeStream();
  }
}

function closeStream() {
  subscription?.close?.();
  subscription = null;
}

async function startRun(input) {
  closeStream();
  workspacePathByRunId.clear();
  fileDriver.reset();
  terminalSink.reset();
  try {
    const { runId } = await api.startRun(input);
    dispatch({ type: "START_PENDING", runId });
    sidebar?.rememberRun({ runId, personaId: input.personaId, task: input.task, startedAt: new Date().toISOString() });
    await resolveWorkspaceFor(runId);
    subscription = subscribeRun(runId, api.baseUrl, {
      onEvent: routeEvent,
      onConnection: (c) => dispatch({ type: "CONNECTION", connection: c }),
    });
  } catch (e) {
    const conflict = e.code === "run_in_progress";
    dispatch({ type: "START_FAILED", error: e.code || "start_failed", conflict });
    if (conflict) vscode.window.showWarningMessage("A Talent Core run is already in progress.");
    else vscode.window.showErrorMessage(`Failed to start run: ${e.code || e.message}`);
  }
}

function stopWatching() { closeStream(); }

async function reopenRun(runId) {
  closeStream();
  workspacePathByRunId.clear();
  fileDriver.reset();
  terminalSink.reset();
  dispatch({ type: "OPEN_RUN", runId });
  await resolveWorkspaceFor(runId);
  subscription = subscribeRun(runId, api.baseUrl, {
    onEvent: routeEvent,
    onConnection: (c) => dispatch({ type: "CONNECTION", connection: c }),
  });
}

async function promptApproval(req) {
  // Webview shows its own prompt (via state). Also surface a modal so an off-screen sidebar
  // doesn't hide the gate. EITHER path posts the decision via the backend choke point.
  const choice = await vscode.window.showInformationMessage(
    `Approve action?\n${req.action}\nReason: ${req.reason}`,
    { modal: true }, "Approve", "Reject",
  );
  if (choice === "Approve" || choice === "Reject") {
    await sendApproval(req.callId, choice === "Approve");
  }
}

async function sendApproval(callId, approved) {
  if (!state.runId) return;
  dispatch({ type: "APPROVAL_SENT" });
  try { await api.decideApproval(state.runId, callId, approved); }
  catch (e) { vscode.window.showErrorMessage(`Approval failed: ${e.code || e.message}`); }
}

export function activate(context) {
  rebuildApi();
  fileDriver = new FileDriver({ resolveWorkspace: resolveWorkspaceFor, typingSpeed: () => cfg().get("typingSpeed") });
  terminalSink = new TerminalSink({ autoShow: () => cfg().get("showTerminal") });
  sidebar = new SidebarProvider(context, { startRun, stopWatching, reopenRun, sendApproval });
  // Inject the roster into the webview the first time it asks for it.
  const origPost = sidebar.post.bind(sidebar);
  sidebar.post = (m) => {
    if (m.type === "init") m.payload = { ...m.payload, roster: rosterJson };
    origPost(m);
  };

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("talentcore.sidebar", sidebar),
    vscode.commands.registerCommand("talentcore.start", () => vscode.commands.executeCommand("talentcore.sidebar.focus")),
    vscode.commands.registerCommand("talentcore.stop", stopWatching),
    vscode.commands.registerCommand("talentcore.reopen", async () => {
      const id = await vscode.window.showInputBox({ prompt: "Run id to reopen" });
      if (id) reopenRun(id.trim());
    }),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration("talentcore.backendUrl")) rebuildApi(); }),
  );
}

export function deactivate() {
  closeStream();
  terminalSink?.dispose();
}
