// Phase D D1: job delegation. pickPersona routing, the task brief, the won-only/already-done
// guards, and the happy path (won job -> child run -> delivered + human notified). A fake LLM
// that returns no tool calls finishes the child run immediately, with no Docker or network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createDataStore } from "../src/data/store.js";
import { delegateJob, pickPersona, buildDelegationTask } from "../src/run/orchestrator.js";
import { removeWorkspace, _resetActiveRun } from "../src/run/manager.js";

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
