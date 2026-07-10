// Minimal HTTP API over node:http (FR-007, FR-019). Endpoints per contracts/http-api.md:
//   POST /runs                 start a run (409 if one active)
//   GET  /runs/:id             run status + result
//   GET  /runs/:id/events      Server-Sent Events: live stream, or replay if finished
//   POST /runs/:id/approvals   decide a pending gated action
// No auth this phase; the Groq key never appears in any response.

import http from "node:http";
import { pathToFileURL } from "node:url";
import { config } from "../config.js";
import { startRun, getRun, decideApproval } from "../run/manager.js";
import { delegateJob, decomposeJob, runJobPlan } from "../run/orchestrator.js";
import { getDataStore } from "../data/store.js";
import { recordInboundEmail } from "../email/inbound.js";
import { pollGmail, startInboundPolling } from "../email/inboundPoller.js";
import { readModelFailures, modelFailureSummary } from "../agent/modelLog.js";
import { replay, runExists, readResult } from "../events/store.js";
import { locateWorktree, listFiles, readFile, WorkspaceUnavailableError, OutsideWorkspaceError } from "../files/workspaceFiles.js";
import { startPreview, stopPreview, getPreview, currentHostPort, sweepOrphans, stopAll } from "../preview/manager.js";
import { proxyTo } from "../preview/proxy.js";

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error("invalid_json")); }
    });
    req.on("error", reject);
  });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const parts = url.pathname.split("/").filter(Boolean); // ["runs", ":id", ...]

    try {
      // POST /runs
      if (req.method === "POST" && parts.length === 1 && parts[0] === "runs") {
        const body = await readBody(req);
        if (!body.personaId || !body.task) return send(res, 400, { error: "invalid_request", detail: "personaId and task required" });
        await stopAll(); // tear down any preview from a previous run before starting a new one
        try {
          const { runId } = startRun({
            personaId: body.personaId,
            task: body.task,
            limits: body.limits || {},
            preauth: { autoApprove: body.autoApprove === true, safe: body.safeApprove === true },
            model: body.model, // "auto" | model id; validated in resolveModelChoice
          });
          return send(res, 201, { runId, status: "running" });
        } catch (e) {
          if (e.code === "run_in_progress") return send(res, 409, { error: "run_in_progress" });
          if (e.code === "unknown_persona") return send(res, 400, { error: "invalid_request", detail: "unknown persona" });
          throw e;
        }
      }

      // GET /runs/:id
      if (req.method === "GET" && parts.length === 2 && parts[0] === "runs") {
        const runId = parts[1];
        const run = getRun(runId);
        if (run) {
          return send(res, 200, {
            runId, status: run.status, result: run.result,
            limits: run.limits, createdAt: run.createdAt, endedAt: run.endedAt,
          });
        }
        if (runExists(runId)) {
          return send(res, 200, { runId, status: "completed", result: readResult(runId) });
        }
        return send(res, 404, { error: "not_found" });
      }

      // GET /runs/:id/files  — list workspace files (confined)
      if (req.method === "GET" && parts.length === 3 && parts[0] === "runs" && parts[2] === "files") {
        try {
          const root = locateWorktree(parts[1]);
          return send(res, 200, { files: listFiles(root) });
        } catch (e) {
          if (e instanceof WorkspaceUnavailableError) return send(res, 404, { error: "workspace_unavailable" });
          throw e;
        }
      }

      // GET /runs/:id/files/content?path=...  — read one file (confined)
      if (req.method === "GET" && parts.length === 4 && parts[0] === "runs" && parts[2] === "files" && parts[3] === "content") {
        const rel = url.searchParams.get("path") || "";
        try {
          const root = locateWorktree(parts[1]);
          return send(res, 200, readFile(root, rel));
        } catch (e) {
          if (e instanceof OutsideWorkspaceError) return send(res, 403, { error: "outside_workspace" });
          if (e instanceof WorkspaceUnavailableError) return send(res, 404, { error: "workspace_unavailable" });
          if (e.code === "ENOENT") return send(res, 404, { error: "not_found" });
          throw e;
        }
      }

      // /preview/* — reverse-proxy to the running preview container (iframe target)
      if (parts[0] === "preview") {
        const port = currentHostPort();
        if (!port) return send(res, 503, { error: "no_preview_running" });
        const rest = url.pathname.replace(/^\/preview/, "") || "/";
        return proxyTo(req, res, port, rest + url.search);
      }

      // POST /runs/:id/preview — start (human action); GET — status; DELETE — stop
      if (parts.length === 3 && parts[0] === "runs" && parts[2] === "preview") {
        const runId = parts[1];
        if (req.method === "POST") {
          const body = await readBody(req);
          try {
            const r = await startPreview(runId, { command: body.command });
            return send(res, 200, r);
          } catch (e) {
            if (e.code === "no_start_command") return send(res, 400, { error: "no_start_command" });
            if (e instanceof WorkspaceUnavailableError) return send(res, 404, { error: "workspace_unavailable" });
            throw e;
          }
        }
        if (req.method === "GET") return send(res, 200, getPreview());
        if (req.method === "DELETE") return send(res, 200, await stopPreview());
      }

      // GET /runs/:id/events  (SSE)
      if (req.method === "GET" && parts.length === 3 && parts[0] === "runs" && parts[2] === "events") {
        const runId = parts[1];
        return streamEvents(req, res, runId);
      }

      // POST /runs/:id/approvals
      if (req.method === "POST" && parts.length === 3 && parts[0] === "runs" && parts[2] === "approvals") {
        const runId = parts[1];
        const body = await readBody(req);
        const r = decideApproval(runId, body.callId, body.approved === true);
        if (r.ok) return send(res, 200, { ok: true });
        if (r.error === "run_not_awaiting_approval") return send(res, 409, { error: r.error });
        return send(res, 404, { error: "not_found" });
      }

      // GET /ops/model-failures — provider/model failure frequency (ops visibility).
      if (req.method === "GET" && parts.length === 2 && parts[0] === "ops" && parts[1] === "model-failures") {
        return send(res, 200, { summary: modelFailureSummary(), recent: readModelFailures(50) });
      }

      // POST /inbound/email — ingest a client reply (provider webhook / IMAP poller).
      // Records only; untrusted content never triggers any outbound action.
      if (req.method === "POST" && parts.length === 2 && parts[0] === "inbound" && parts[1] === "email") {
        const body = await readBody(req);
        const r = await recordInboundEmail(body);
        if (r.ok) return send(res, 201, r.output);
        return send(res, 400, { error: r.error });
      }

      // POST /inbound/poll — poll the mailbox now for new lead replies (manual trigger).
      if (req.method === "POST" && parts.length === 2 && parts[0] === "inbound" && parts[1] === "poll") {
        const r = await pollGmail();
        return send(res, r.ok ? 200 : 400, r);
      }

      // GET /jobs — list all jobs (CRM/delegation visibility)
      if (req.method === "GET" && parts.length === 1 && parts[0] === "jobs") {
        return send(res, 200, { jobs: getDataStore().jobs.list() });
      }

      // POST /jobs — seed a job manually (humans); agents use the crm_record_job tool.
      if (req.method === "POST" && parts.length === 1 && parts[0] === "jobs") {
        const body = await readBody(req);
        if (!body.title) return send(res, 400, { error: "invalid_request", detail: "title required" });
        const job = getDataStore().jobs.create({
          title: body.title,
          description: body.description ?? null,
          leadId: body.leadId ?? null,
          status: "proposed",
          assignedPersonaId: null,
        });
        return send(res, 201, { job });
      }

      // GET /jobs/:id — job plus its subtask plan (if any)
      if (req.method === "GET" && parts.length === 2 && parts[0] === "jobs") {
        const store = getDataStore();
        const job = store.jobs.get(parts[1]);
        if (!job) return send(res, 404, { error: "not_found" });
        return send(res, 200, { job, tasks: store.tasks.list((t) => t.jobId === job.id) });
      }

      // GET /jobs/:id/tasks — the subtask plan
      if (req.method === "GET" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "tasks") {
        const store = getDataStore();
        if (!store.jobs.get(parts[1])) return send(res, 404, { error: "not_found" });
        return send(res, 200, { tasks: store.tasks.list((t) => t.jobId === parts[1]) });
      }

      // POST /jobs/:id/win — human commits to the job (precondition for delegation).
      // Optional body { assignedPersonaId } pins who delivers it.
      if (req.method === "POST" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "win") {
        const body = await readBody(req);
        const patch = { status: "won" };
        if (body.assignedPersonaId) patch.assignedPersonaId = body.assignedPersonaId;
        const job = getDataStore().jobs.update(parts[1], patch);
        return job ? send(res, 200, { job }) : send(res, 404, { error: "not_found" });
      }

      // POST /jobs/:id/delegate — route a won job to a persona and spawn a child run (D1).
      if (req.method === "POST" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "delegate") {
        const body = await readBody(req);
        const r = await delegateJob(parts[1], { personaId: body.personaId });
        if (r.ok) return send(res, 201, r.output);
        const status = { job_not_found: 404, job_not_won: 409, already_delegated: 409, at_capacity: 409, unknown_persona: 400 }[r.error] || 400;
        return send(res, status, { error: r.error, detail: r.detail });
      }

      // POST /jobs/:id/plan — decompose a won job into subtasks (D2). Body { subtasks: [...] }.
      if (req.method === "POST" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "plan") {
        const body = await readBody(req);
        const r = decomposeJob(parts[1], body.subtasks);
        if (r.ok) return send(res, 201, { tasks: r.tasks });
        const status = { job_not_found: 404, job_not_won: 409, already_delegated: 409, already_planned: 409, unknown_persona: 400, invalid_plan: 400 }[r.error] || 400;
        return send(res, status, { error: r.error, detail: r.detail });
      }

      // POST /jobs/:id/run-plan — execute the subtask plan as a DAG (D2). Settles in background.
      if (req.method === "POST" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "run-plan") {
        const r = await runJobPlan(parts[1]);
        if (r.ok) return send(res, 201, r.output);
        const status = { job_not_found: 404, no_plan: 409, already_running: 409 }[r.error] || 400;
        return send(res, status, { error: r.error, detail: r.detail });
      }

      return send(res, 404, { error: "not_found" });
    } catch (e) {
      return send(res, 500, { error: "internal_error", detail: e.message });
    }
  });
}

function streamEvents(req, res, runId) {
  const run = getRun(runId);
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const lastId = Number(req.headers["last-event-id"] || -1);
  const write = (event) => {
    if (event.seq <= lastId) return;
    res.write(`id: ${event.seq}\n`);
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  if (run && !isTerminal(run.status)) {
    // Live: replay any persisted-so-far events, then subscribe.
    if (runExists(runId)) { try { replay(runId).forEach(write); } catch { /* none yet */ } }
    const unsub = run.bus.subscribe((event) => {
      write(event);
      if (event.type === "result") { unsub(); res.end(); }
    });
    req.on("close", unsub);
    return;
  }

  // Finished (or unknown live): replay the stored log then close.
  if (runExists(runId)) {
    try { replay(runId).forEach(write); } catch { /* ignore */ }
    return res.end();
  }
  res.writeHead(404);
  res.end();
}

function isTerminal(status) {
  return status === "completed" || status === "failed" || status === "halted";
}

// Run directly: `node server/src/http/server.js`. Compare via pathToFileURL so the
// entrypoint check works on Windows (file:///C:/…) as well as macOS/Linux (file:///…).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  sweepOrphans().catch(() => {}); // clear any preview containers left by a prior process
  const server = createServer();
  server.listen(config.httpPort, () => {
    console.log(`agent runtime HTTP server on :${config.httpPort}`);
    const poller = startInboundPolling(); // ingest lead replies if IMAP is enabled
    if (poller.started) console.log(`[imap] polling ${config.imap.mailbox} every ${config.imap.pollMs}ms for lead replies`);
  });
  // Guaranteed teardown: never leave a preview container orphaned on shutdown.
  const shutdown = () => { stopAll().finally(() => process.exit(0)); };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
