// Hosts the sidebar webview and wires postMessage ↔ extension-host. The host owns all
// side effects (HTTP/SSE, file open, terminal, approvals); the webview is view-only.
import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";

const RECENT_KEY = "talentcore.recentRuns";
const MAX_RECENT = 10;

export class SidebarProvider {
  /**
   * @param {vscode.ExtensionContext} context
   * @param {{ startRun(input): Promise<void>, stopWatching(): void, reopenRun(runId): void, sendApproval(callId, approved): Promise<void> }} host
   */
  constructor(context, host) {
    this.context = context;
    this.host = host;
    /** @type {vscode.WebviewView | null} */
    this.view = null;
  }

  /** Push a message into the webview (no-op if not visible). */
  post(message) {
    this.view?.webview.postMessage(message);
  }

  /** Record a runId in the recent-runs list (most recent first, capped at MAX_RECENT). */
  rememberRun(meta) {
    const cur = this.context.workspaceState.get(RECENT_KEY, []);
    const filtered = cur.filter((r) => r.runId !== meta.runId);
    const next = [meta, ...filtered].slice(0, MAX_RECENT);
    this.context.workspaceState.update(RECENT_KEY, next);
    this.post({ type: "recent-runs", payload: next });
  }

  /** vscode.WebviewViewProvider implementation. */
  resolveWebviewView(view) {
    this.view = view;
    const webviewDir = vscode.Uri.joinPath(this.context.extensionUri, "out", "webview");
    view.webview.options = { enableScripts: true, localResourceRoots: [webviewDir] };
    view.webview.html = this._renderHtml(view.webview, webviewDir);

    view.webview.onDidReceiveMessage(async (msg) => {
      switch (msg.type) {
        case "ready":
          this.post({
            type: "init",
            payload: {
              backendUrl: vscode.workspace.getConfiguration("talentcore").get("backendUrl"),
              recentRuns: this.context.workspaceState.get(RECENT_KEY, []),
            },
          });
          break;
        case "start":
          this.host.startRun(msg.payload).catch((e) => this.post({ type: "error", payload: { message: e.code || e.message } }));
          break;
        case "stop":
          this.host.stopWatching();
          break;
        case "reopen":
          this.host.reopenRun(msg.payload.runId);
          break;
        case "decide":
          this.host.sendApproval(msg.payload.callId, msg.payload.approved).catch(() => {});
          break;
        default:
          break;
      }
    });
  }

  _renderHtml(webview, webviewDir) {
    const html = fs.readFileSync(path.join(webviewDir.fsPath, "index.html"), "utf8");
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDir, "main.css"));
    const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDir, "main.js"));
    const cspSource = webview.cspSource;
    return html
      .replace(/__CSP_SOURCE__/g, cspSource)
      .replace(/__CSS_URI__/g, String(cssUri))
      .replace(/__JS_URI__/g, String(jsUri));
  }
}
