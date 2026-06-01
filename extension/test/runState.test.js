// T008: reducer transitions + gap-free resume (FR-005 / SC-006).
import { test } from "node:test";
import assert from "node:assert/strict";
import { reducer, initialState } from "../src/state/runState.js";

const ev = (seq, type, data = {}) => ({ seq, ts: "t", type, data });

test("accumulates events in seq order, ignores dupes/older seq (resume)", () => {
  let s = reducer(initialState, { type: "EVENT", event: ev(0, "status", { status: "running" }) });
  s = reducer(s, { type: "EVENT", event: ev(1, "thought", { text: "hi" }) });
  // simulate resume — backend replays seq 1 and continues
  s = reducer(s, { type: "EVENT", event: ev(1, "thought", { text: "hi" }) });
  s = reducer(s, { type: "EVENT", event: ev(2, "thought", { text: "go" }) });
  assert.deepEqual(s.events.map((e) => e.seq), [0, 1, 2]);
  assert.equal(s.status, "running");
});

test("approval_request sets pendingApproval; only approval_decision/APPROVAL_SENT clears it", () => {
  let s = reducer(initialState, { type: "EVENT", event: ev(0, "approval_request", { callId: "c1", action: "a", reason: "r" }) });
  assert.deepEqual(s.pendingApproval, { callId: "c1", action: "a", reason: "r" });
  s = reducer(s, { type: "EVENT", event: ev(1, "thought") });
  assert.ok(s.pendingApproval, "thought must NOT clear pending approval");
  s = reducer(s, { type: "APPROVAL_SENT" });
  assert.equal(s.pendingApproval, null);
});

test("result event sets RunResult + terminal status", () => {
  const s = reducer(initialState, { type: "EVENT", event: ev(0, "result", { outcome: "success", reason: "task complete", filesChanged: ["a.js"] }) });
  assert.equal(s.result.outcome, "success");
  assert.equal(s.status, "completed");
});

test("halted/failed outcomes map correctly", () => {
  const halted = reducer(initialState, { type: "EVENT", event: ev(0, "result", { outcome: "halted", reason: "limit" }) });
  assert.equal(halted.status, "halted");
  const failed = reducer(initialState, { type: "EVENT", event: ev(0, "result", { outcome: "failure", reason: "boom" }) });
  assert.equal(failed.status, "failed");
});

test("START_FAILED with run_in_progress flags activeRunConflict", () => {
  const s = reducer(initialState, { type: "START_FAILED", error: "active", conflict: true });
  assert.equal(s.activeRunConflict, true);
  assert.equal(s.status, "idle");
});
