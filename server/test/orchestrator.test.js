// Phase D D1: job delegation. pickPersona routing, the task brief, the won-only/already-done
// guards, and the happy path (won job -> child run -> delivered + human notified). A fake LLM
// that returns no tool calls finishes the child run immediately, with no Docker or network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createDataStore } from "../src/data/store.js";
import { delegateJob, pickPersona, buildDelegationTask, decomposeJob, runJobPlan } from "../src/run/orchestrator.js";
import { removeWorkspace, _resetActiveRun } from "../src/run/manager.js";

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "orch-"));
const fastLlm = { complete: async () => ({ usage: { total_tokens: 1 }, message: { content: "done.", tool_calls: [] } }) };
const fakeNotifier = { available: () => [], send: async () => {} };

test("pickPersona: explicit assignment wins, else rule match, else default", () => {
  assert.equal(pickPersona({ assignedPersonaId: "pm", title: "Build the Android app" }), "pm");
  assert.equal(pickPersona({ title: "Build the Android app in Kotlin" }), "sad");
  assert.equal(pickPersona({ title: "Organize the team offsite logistics" }), "sfd"); // default
  assert.equal(pickPersona({ assignedPersonaId: "nope", title: "iOS SwiftUI work" }), "sio"); // invalid assignment ignored
});

test("buildDelegationTask includes the client and the project title", () => {
  const task = buildDelegationTask(
    { title: "Landing page", description: "Make it fast." },
    { name: "Acme", company: "Acme Inc" },
  );
  assert.match(task, /Acme Inc/);
  assert.match(task, /Landing page/);
  assert.match(task, /Make it fast\./);
});

test("delegateJob rejects unknown / not-won / already-delegated jobs", async () => {
  const store = createDataStore(tmp());
  assert.equal((await delegateJob("nope", { store })).error, "job_not_found");

  const proposed = store.jobs.create({ title: "X", status: "proposed" });
  assert.equal((await delegateJob(proposed.id, { store })).error, "job_not_won");

  const dup = store.jobs.create({ title: "Y", status: "won", runId: "r1" });
  assert.equal((await delegateJob(dup.id, { store })).error, "already_delegated");
});

test("delegateJob spawns a run for a won job, then marks it delivered + notifies", async () => {
  _resetActiveRun();
  const store = createDataStore(tmp());
  const lead = store.leads.create({ source: "web", name: "Acme", status: "won" });
  const job = store.jobs.create({ leadId: lead.id, title: "Build a thing", status: "won" });

  const r = await delegateJob(job.id, { store, notifier: fakeNotifier, llm: fastLlm });
  try {
    assert.ok(r.ok, r.error);
    assert.equal(r.output.personaId, "sfd"); // default route
    assert.equal(store.jobs.get(job.id).status, "in_progress");
    assert.equal(store.jobs.get(job.id).runId, r.output.runId);

    await r.settled; // child run finished + job settled

    assert.equal(store.jobs.get(job.id).status, "delivered");
    assert.ok(
      store.notifications.list().some((n) => n.relatedType === "job" && n.relatedId === job.id),
      "a human-review notification was recorded",
    );
  } finally {
    removeWorkspace(r.output?.runId);
  }
});

// --- D2: plan execution ---

function wonJob(store, title = "Project") {
  const lead = store.leads.create({ source: "web", name: "Acme", status: "won" });
  return store.jobs.create({ leadId: lead.id, title, status: "won" });
}

test("decomposeJob validates the plan (keys, deps, cycles, persona, status)", () => {
  const store = createDataStore(tmp());
  const job = wonJob(store);

  const empty = decomposeJob(job.id, [], { store });
  assert.equal(empty.error, "invalid_plan");
  assert.equal(empty.detail, "empty_plan");
  assert.equal(decomposeJob(job.id, [{ key: "a", title: "A" }, { key: "a", title: "A2" }], { store }).detail, "duplicate_key:a");
  assert.equal(decomposeJob(job.id, [{ key: "a", title: "A", dependsOn: ["x"] }], { store }).detail, "unknown_dependency:x");
  assert.equal(
    decomposeJob(job.id, [{ key: "a", title: "A", dependsOn: ["b"] }, { key: "b", title: "B", dependsOn: ["a"] }], { store }).detail,
    "cycle_detected",
  );
  assert.equal(decomposeJob(job.id, [{ key: "a", title: "A", personaId: "nope" }], { store }).error, "unknown_persona");

  const proposed = store.jobs.create({ title: "X", status: "proposed" });
  assert.equal(decomposeJob(proposed.id, [{ key: "a", title: "A" }], { store }).error, "job_not_won");

  // happy: creates tasks; second decompose is rejected
  const ok = decomposeJob(job.id, [{ key: "a", title: "Design" }, { key: "b", title: "Build", dependsOn: ["a"] }], { store });
  assert.ok(ok.ok);
  assert.equal(ok.tasks.length, 2);
  assert.equal(decomposeJob(job.id, [{ key: "c", title: "C" }], { store }).error, "already_planned");
});

test("runJobPlan honors dependency order and marks the job delivered", async () => {
  const store = createDataStore(tmp());
  const job = wonJob(store);
  decomposeJob(job.id, [
    { key: "a", title: "A" },
    { key: "b", title: "B", dependsOn: ["a"] },
    { key: "c", title: "C", dependsOn: ["b"] },
  ], { store });

  const order = [];
  const spawn = async (task) => { order.push(task.key); return { outcome: "success" }; };
  const r = await runJobPlan(job.id, { store, spawn, notifier: fakeNotifier });
  assert.ok(r.ok);
  const res = await r.settled;
  assert.deepEqual(order, ["a", "b", "c"], "ran in dependency order");
  assert.ok(res.ok);
  assert.equal(store.jobs.get(job.id).status, "delivered");
  assert.ok(store.tasks.list((t) => t.jobId === job.id).every((t) => t.status === "delivered"));
});

test("runJobPlan runs independent subtasks in parallel", async () => {
  const store = createDataStore(tmp());
  const job = wonJob(store);
  decomposeJob(job.id, [{ key: "a", title: "A" }, { key: "b", title: "B" }], { store });

  let active = 0;
  let peak = 0;
  const spawn = async () => { active += 1; peak = Math.max(peak, active); await delay(10); active -= 1; return { outcome: "success" }; };
  const r = await runJobPlan(job.id, { store, spawn, notifier: fakeNotifier, maxParallel: 2 });
  await r.settled;
  assert.equal(peak, 2, "both independent subtasks ran concurrently");
});

test("runJobPlan blocks dependents of a failed subtask and fails the job", async () => {
  const store = createDataStore(tmp());
  const job = wonJob(store);
  decomposeJob(job.id, [{ key: "a", title: "A" }, { key: "b", title: "B", dependsOn: ["a"] }], { store });

  const spawn = async (task) => ({ outcome: task.key === "a" ? "halted" : "success" });
  const r = await runJobPlan(job.id, { store, spawn, notifier: fakeNotifier });
  const res = await r.settled;
  assert.equal(res.ok, false);
  const tasks = store.tasks.list((t) => t.jobId === job.id);
  assert.equal(tasks.find((t) => t.key === "a").status, "failed");
  assert.equal(tasks.find((t) => t.key === "b").status, "blocked", "dependent never ran");
  assert.equal(store.jobs.get(job.id).status, "failed");
  assert.ok(store.notifications.list().some((n) => n.relatedId === job.id));
});

test("runJobPlan rejects a job with no plan", async () => {
  const store = createDataStore(tmp());
  const job = wonJob(store);
  assert.equal((await runJobPlan(job.id, { store })).error, "no_plan");
});
