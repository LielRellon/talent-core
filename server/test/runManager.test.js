// Multi-run substrate (Phase D prerequisite): the run manager tracks many runs by id, caps
// concurrency, retains finished runs for queries, and evicts the oldest beyond retention.
//
// Env is set BEFORE importing the manager so config picks up the small test caps. The manager
// is imported dynamically inside each test for the same reason (static imports are hoisted and
// would load config first). A fake LLM that returns no tool calls finishes a run immediately
// without touching Docker, the network, or the dispatch path.
process.env.MAX_CONCURRENT_RUNS = "2";
process.env.RUN_RETENTION = "2";

import { test } from "node:test";
import assert from "node:assert/strict";

const DONE = { usage: { total_tokens: 1 }, message: { content: "done.", tool_calls: [] } };

// Finishes on the first iteration.
const fastLlm = { complete: async () => DONE };

// Stays in `complete()` until release() is called — keeps a run in the "running" state so we
// can observe concurrency before it finishes.
function blockingLlm() {
  let release;
  const gate = new Promise((r) => { release = r; });
  return { release: () => release(), llm: { complete: async () => { await gate; return DONE; } } };
}

const tick = () => new Promise((r) => setImmediate(r));

test("enforces the concurrency cap, then frees the slot when a run finishes", async () => {
  const { startRun, getActiveRuns, _resetActiveRun, removeWorkspace } = await import("../src/run/manager.js");
  _resetActiveRun();
  const a = blockingLlm();
  const b = blockingLlm();
  const ids = [];
  try {
    const r1 = startRun({ personaId: "sfe", task: "noop", llm: a.llm });
    const r2 = startRun({ personaId: "sfe", task: "noop", llm: b.llm });
    ids.push(r1.runId, r2.runId);
    await tick();
    assert.equal(getActiveRuns().length, 2, "two runs active concurrently");
    assert.throws(
      () => startRun({ personaId: "sfe", task: "noop", llm: fastLlm }),
      /run_in_progress/,
      "third run rejected at capacity",
    );
    a.release();
    b.release();
    await Promise.all([r1.done, r2.done]);
    assert.equal(getActiveRuns().length, 0, "slots freed after both finish");

    const r3 = startRun({ personaId: "sfe", task: "noop", llm: fastLlm });
    ids.push(r3.runId);
    await r3.done;
  } finally {
    a.release();
    b.release();
    ids.forEach(removeWorkspace);
  }
});

test("retains finished runs for status/result queries", async () => {
  const { startRun, getRun, getActiveRuns, listRuns, _resetActiveRun, removeWorkspace } = await import("../src/run/manager.js");
  _resetActiveRun();
  const r = startRun({ personaId: "sfe", task: "noop", llm: fastLlm });
  try {
    const result = await r.done;
    assert.equal(result.outcome, "success");
    assert.equal(getRun(r.runId)?.status, "completed", "finished run still queryable");
    assert.equal(getActiveRuns().length, 0);
    assert.ok(listRuns().some((x) => x.id === r.runId));
  } finally {
    removeWorkspace(r.runId);
  }
});

test("evicts the oldest finished runs beyond retention", async () => {
  const { startRun, getRun, listRuns, _resetActiveRun, removeWorkspace } = await import("../src/run/manager.js");
  _resetActiveRun();
  const ids = [];
  try {
    for (let i = 0; i < 3; i += 1) {
      const r = startRun({ personaId: "sfe", task: "noop", llm: fastLlm });
      ids.push(r.runId);
      await r.done; // eviction runs in the run's finally
    }
    assert.equal(listRuns().length, 2, "retention=2 keeps only two");
    assert.equal(getRun(ids[0]), null, "oldest run evicted");
    assert.ok(getRun(ids[2]), "newest run retained");
  } finally {
    ids.forEach(removeWorkspace);
  }
});
