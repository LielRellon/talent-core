// Preview manager state machine + safety, with an injected fake runner (no Docker).
// Covers US1 (running/failed), US2 (no-secret argv, single port, lifetime), US3 (stop,
// single-preview, orphan sweep).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { config } from "../src/config.js";
import { buildRunArgs } from "../src/preview/containerRunner.js";
import * as mgr from "../src/preview/manager.js";

// Create a fake worktree so locateWorktree(runId) resolves to worktreesDir/<runId>.
function makeWorktree(runId, pkg = { scripts: { start: "node server.js" } }) {
  const dir = path.join(config.worktreesDir, runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
  return dir;
}

function fakeRunner() {
  const calls = { start: [], stop: [], sweep: [] };
  return {
    calls,
    async start(opts) { calls.start.push(opts); return { name: opts.name }; },
    logs() { return () => {}; },
    async stop(name) { calls.stop.push(name); },
    async sweep(prefix) { calls.sweep.push(prefix); },
  };
}

beforeEach(async () => { await mgr.stopAll(); });

test("start → running when the app serves before timeout", async () => {
  const r = fakeRunner(); mgr._setRunner(r);
  makeWorktree("prev-run-1");
  const res = await mgr.startPreview("prev-run-1", {}, { allocatePort: async () => 51234, waitForReady: async () => true });
  assert.equal(res.status, "running");
  assert.equal(res.url, "/api/agent/preview/");
  assert.equal(r.calls.start.length, 1);
  await mgr.stopAll();
});

test("start → failed when it never serves (and container is stopped)", async () => {
  const r = fakeRunner(); mgr._setRunner(r);
  makeWorktree("prev-run-2");
  const res = await mgr.startPreview("prev-run-2", {}, { allocatePort: async () => 51235, waitForReady: async () => false });
  assert.equal(res.status, "failed");
  assert.ok(r.calls.stop.includes(`${config.previewNamePrefix}prev-run-2`));
});

test("no_start_command when none detected and none supplied", async () => {
  mgr._setRunner(fakeRunner());
  makeWorktree("prev-run-3", { name: "no-scripts" });
  await assert.rejects(
    () => mgr.startPreview("prev-run-3", {}, { allocatePort: async () => 1, waitForReady: async () => true }),
    (e) => e.code === "no_start_command",
  );
});

test("SAFETY: runner args carry only PORT, one 127.0.0.1 port, workspace mount — no host secrets", () => {
  process.env.GROQ_API_KEY = "gsk_should_not_leak";
  const args = buildRunArgs({ name: "talentcore-preview-x", worktree: "/ws", hostPort: 5000, ctrPort: 3000, command: "npm start" });
  const joined = args.join(" ");
  assert.ok(joined.includes("-p 127.0.0.1:5000:3000"), "single localhost-bound port");
  assert.ok(joined.includes("-e PORT=3000"), "PORT injected");
  assert.ok(joined.includes("-v /ws:/workspace"), "workspace-only mount");
  assert.ok(!joined.includes("GROQ"), "no GROQ key");
  assert.ok(!joined.includes("gsk_should_not_leak"), "no secret value");
  // exactly one -e and it is PORT
  const envFlags = args.filter((a, i) => a === "-e").map((_, i) => args[args.indexOf("-e") + 1]);
  assert.deepEqual(envFlags, ["PORT=3000"]);
  delete process.env.GROQ_API_KEY;
});

test("single-preview: starting a second stops the first", async () => {
  const r = fakeRunner(); mgr._setRunner(r);
  makeWorktree("prev-a"); makeWorktree("prev-b");
  await mgr.startPreview("prev-a", {}, { allocatePort: async () => 5001, waitForReady: async () => true });
  await mgr.startPreview("prev-b", {}, { allocatePort: async () => 5002, waitForReady: async () => true });
  assert.ok(r.calls.stop.includes(`${config.previewNamePrefix}prev-a`), "first preview stopped");
  assert.equal(mgr.getPreview().runId, "prev-b");
  await mgr.stopAll();
});

test("stopPreview tears down and is idempotent", async () => {
  const r = fakeRunner(); mgr._setRunner(r);
  makeWorktree("prev-stop");
  await mgr.startPreview("prev-stop", {}, { allocatePort: async () => 5003, waitForReady: async () => true });
  assert.equal((await mgr.stopPreview()).status, "stopped");
  assert.equal((await mgr.stopPreview()).status, "idle"); // idempotent
});

test("bounded lifetime auto-stops the preview", async () => {
  const r = fakeRunner(); mgr._setRunner(r);
  makeWorktree("prev-life");
  const saved = config.previewMaxLifetimeMs;
  config.previewMaxLifetimeMs = 40; // tiny ceiling for the test
  try {
    await mgr.startPreview("prev-life", {}, { allocatePort: async () => 5004, waitForReady: async () => true });
    assert.equal(mgr.getPreview().status, "running");
    await new Promise((r) => setTimeout(r, 120)); // exceed the ceiling
    assert.equal(mgr.getPreview().status, "idle"); // auto-stopped
    assert.ok(r.calls.stop.includes(`${config.previewNamePrefix}prev-life`));
  } finally {
    config.previewMaxLifetimeMs = saved;
  }
});

test("sweepOrphans asks the runner to sweep the preview prefix", async () => {
  const r = fakeRunner(); mgr._setRunner(r);
  await mgr.sweepOrphans();
  assert.ok(r.calls.sweep.includes(config.previewNamePrefix));
});
