// Single live-preview lifecycle (Phase 4). Human-gated start, sandboxed container,
// bounded lifetime, guaranteed teardown + startup orphan sweep. The container runner is
// injectable so the state machine is testable without Docker.
//
// Safety (constitution Principle I): the runner is invoked with only the workspace mount,
// a single 127.0.0.1-bound port, and a PORT env var — never host secrets. There is no
// agent tool for this; it is reachable only via the human-triggered HTTP endpoint.

import { config } from "../config.js";
import { dockerRunner } from "./containerRunner.js";
import { detectStartCommand } from "./detect.js";
import { allocatePort, waitForReady } from "./port.js";
import { locateWorktree } from "../files/workspaceFiles.js";

const LOG_CAP = 500;

let runner = dockerRunner;
let current = null;        // the single Preview, or null
let lifetimeTimer = null;
let stopLogs = null;

/** For tests: swap the container runner + readiness/port impls. */
export function _setRunner(r) { runner = r; }

function reset() {
  if (lifetimeTimer) { clearTimeout(lifetimeTimer); lifetimeTimer = null; }
  if (stopLogs) { try { stopLogs(); } catch { /* ignore */ } stopLogs = null; }
  current = null;
}

/** Remove any orphaned preview containers left by a previous process. Call on startup. */
export async function sweepOrphans() {
  await runner.sweep(config.previewNamePrefix);
}

export function getPreview() {
  if (!current) return { status: "idle" };
  const { runId, status, command, hostPort, url, startedAt, error, logs } = current;
  return { runId, status, command, hostPort, url, startedAt, error, logsTail: logs.slice(-100) };
}

export function currentHostPort() {
  return current && current.status === "running" ? current.hostPort : null;
}

/**
 * Start (or restart) the preview for a run. Human-initiated only.
 * deps lets tests inject port/readiness helpers.
 */
export async function startPreview(runId, { command } = {}, deps = {}) {
  const _alloc = deps.allocatePort || allocatePort;
  const _ready = deps.waitForReady || waitForReady;

  // Single-preview invariant: stop any existing one first.
  if (current) await stopPreview();

  const worktree = locateWorktree(runId); // throws workspace_unavailable

  let cmd = command;
  if (!cmd) {
    const detected = detectStartCommand(worktree);
    if (!detected) { const e = new Error("no_start_command"); e.code = "no_start_command"; throw e; }
    cmd = detected.command;
  }

  const ctrPort = config.previewContainerPort;
  const hostPort = await _alloc();
  const name = `${config.previewNamePrefix}${runId}`;

  current = {
    runId, status: "starting", command: cmd, hostPort, ctrPort, containerName: name,
    url: "/api/agent/preview/", startedAt: new Date().toISOString(), error: null, logs: [],
  };

  // Bounded lifetime: auto-stop at the ceiling.
  lifetimeTimer = setTimeout(() => { stopPreview().catch(() => {}); }, config.previewMaxLifetimeMs);
  if (lifetimeTimer.unref) lifetimeTimer.unref();

  try {
    await runner.start({ name, worktree, hostPort, ctrPort, command: cmd, image: config.previewImage });
  } catch (e) {
    current.status = "failed";
    current.error = e.code || e.message || "start_failed";
    return getPreview();
  }

  // Capture logs into the ring buffer.
  stopLogs = runner.logs(name, (line) => {
    if (!current) return;
    current.logs.push(line);
    if (current.logs.length > LOG_CAP) current.logs.splice(0, current.logs.length - LOG_CAP);
  });

  // Readiness: serves before timeout → running, else failed.
  const ready = await _ready(hostPort, "127.0.0.1", config.previewStartTimeoutMs);
  if (!current) return { status: "idle" }; // stopped while starting
  if (ready) {
    current.status = "running";
  } else {
    current.status = "failed";
    current.error = "did_not_serve";
    await runner.stop(name);
  }
  return getPreview();
}

/** Stop the current preview (idempotent). */
export async function stopPreview() {
  if (!current) return { status: "idle" };
  const name = current.containerName;
  reset();
  await runner.stop(name);
  return { status: "stopped" };
}

/** Stop the preview if it belongs to a given run (called on run end). */
export async function stopForRun(runId) {
  if (current && current.runId === runId) await stopPreview();
}

/** Stop everything (called on backend shutdown). */
export async function stopAll() {
  if (current) await stopPreview();
}
