// Phase D, Slice 1 (D1): job delegation. When a human marks a job `won`, delegateJob() routes
// it to a role persona and spawns a child run (the multi-run substrate lets several run at
// once). The job records its run; when the run settles, the job is marked delivered/failed and
// a human is notified to review. One job -> one run; no decomposition or fan-out yet (that's D2).
//
// Trigger is human (a job reaches `won` by a human action), persona selection is rule-based
// (overridable), and the child run delivers in its sandboxed worktree like any engineering run.

import { config } from "../config.js";
import { getDataStore } from "../data/store.js";
import { getNotifier } from "../notify/notifier.js";
import { getPersona } from "../agent/personas.js";
import { notifyHuman } from "../tools/notifyHuman.js";
import { startRun } from "./manager.js";

// Keyword -> persona id, first match wins. Matched against the job's title, description, and
// tags. Falls back to config.delegationDefaultPersona when nothing matches.
const PERSONA_RULES = [
  [/\b(android|kotlin|jetpack|play store)\b/i, "sad"],
  [/\b(ios|swift|swiftui|app store|apple)\b/i, "sio"],
  [/\b(qa|test|testing|quality|bug)\b/i, "qa"],
  [/\b(research|market|competitive|analysis)\b/i, "re"],
  [/\b(marketing|campaign|brand|go-to-market)\b/i, "mkt"],
  [/\b(social|content calendar|instagram|tiktok)\b/i, "smm"],
  [/\b(account|budget|invoice|payroll|finance|tax)\b/i, "acc"],
  [/\b(frontend|backend|fullstack|full-stack|web app|api|react|node|database)\b/i, "sfd"],
];

/** Pick the persona to deliver a job. Explicit (valid) assignment wins; else rule; else default. */
export function pickPersona(job) {
  if (job.assignedPersonaId && getPersona(job.assignedPersonaId)) return job.assignedPersonaId;
  const hay = [job.title, job.description, ...(job.tags || [])].filter(Boolean).join(" ");
  for (const [re, id] of PERSONA_RULES) if (re.test(hay)) return id;
  return config.delegationDefaultPersona;
}

/** Build the child run's task brief from the job and its lead. */
export function buildDelegationTask(job, lead) {
  const client = lead?.company || lead?.name || (job.leadId ? `lead ${job.leadId}` : "the client");
  const lines = [
    `You have been assigned a won project for ${client}.`,
    "",
    `Project: ${job.title}`,
  ];
  if (job.description) lines.push("", "Details:", job.description);
  lines.push("", "Deliver the work in your workspace. Build, run, and verify it before you finish.");
  return lines.join("\n");
}

/**
 * Delegate a won job to a role persona by spawning a child run.
 * @param {string} jobId
 * @param {object} [opts] { personaId?, store?, notifier?, llm?, limits?, keepWorkspace? }
 *   Deps are injectable for tests; real callers pass nothing and get the process singletons.
 * @returns {Promise<{ ok, output?, settled?, error?, detail? }>} `settled` resolves when the
 *   child run finishes and the job has been marked delivered/failed (not serialized over HTTP).
 */
export async function delegateJob(jobId, opts = {}) {
  const store = opts.store || getDataStore();

  const job = store.jobs.get(jobId);
  if (!job) return { ok: false, error: "job_not_found" };
  if (job.status !== "won") {
    return { ok: false, error: "job_not_won", detail: `job is "${job.status}"; mark it won before delegating` };
  }
  if (job.runId) return { ok: false, error: "already_delegated", detail: `already delegated to run ${job.runId}` };

  const personaId = opts.personaId || pickPersona(job);
  if (!getPersona(personaId)) return { ok: false, error: "unknown_persona", detail: personaId };

  const lead = job.leadId ? store.leads.get(job.leadId) : null;
  const task = buildDelegationTask(job, lead);

  let started;
  try {
    started = startRun({ personaId, task, llm: opts.llm, limits: opts.limits, keepWorkspace: opts.keepWorkspace });
  } catch (e) {
    if (e.code === "run_in_progress") return { ok: false, error: "at_capacity", detail: e.detail };
    return { ok: false, error: e.code || "start_failed", detail: e.message };
  }

  store.jobs.update(jobId, { status: "in_progress", assignedPersonaId: personaId, runId: started.runId });

  // Settle the job when the child run finishes. Runs in the background; never throws out.
  const settled = started.done
    .then((result) => onRunSettled({ jobId, personaId, result, store, notifier: opts.notifier }))
    .catch(() => {});

  return { ok: true, output: { jobId, runId: started.runId, personaId, status: "in_progress" }, settled };
}

// Mark the job delivered/failed and notify a human to review the outcome.
async function onRunSettled({ jobId, personaId, result, store, notifier }) {
  const ok = result.outcome === "success";
  store.jobs.update(jobId, {
    status: ok ? "delivered" : "failed",
    runOutcome: result.outcome,
    runSummary: result.summary,
  });
  const title = store.jobs.get(jobId)?.title || jobId;
  await notifyHuman(
    {
      kind: ok ? "human_decision" : "escalation",
      summary: ok
        ? `Job delivered: "${title}" by ${personaId} — ready for human review`
        : `Job failed: "${title}" (${personaId}) — ${result.reason}`,
      details: result.summary,
      relatedType: "job",
      relatedId: jobId,
    },
    { store, notifier: notifier || getNotifier() },
  );
}

// ---------------------------------------------------------------------------
// D2: plan execution — decompose a job into subtasks and run them as a DAG.
// ---------------------------------------------------------------------------

// Validate a list of subtask specs ({ key, title, description?, personaId?, dependsOn? }).
// Returns null when valid, else a short error code/detail string.
function validatePlan(specs) {
  if (!Array.isArray(specs) || specs.length === 0) return "empty_plan";
  const keys = new Set();
  for (const s of specs) {
    if (!s || !s.key || !s.title) return "invalid_subtask";
    if (keys.has(s.key)) return `duplicate_key:${s.key}`;
    keys.add(s.key);
  }
  for (const s of specs) {
    for (const d of s.dependsOn || []) if (!keys.has(d)) return `unknown_dependency:${d}`;
  }
  // Cycle detection via Kahn's algorithm.
  const indeg = new Map([...keys].map((k) => [k, 0]));
  const adj = new Map([...keys].map((k) => [k, []]));
  for (const s of specs) {
    for (const d of s.dependsOn || []) {
      indeg.set(s.key, indeg.get(s.key) + 1);
      adj.get(d).push(s.key);
    }
  }
  const queue = [...keys].filter((k) => indeg.get(k) === 0);
  let seen = 0;
  while (queue.length) {
    const k = queue.shift();
    seen += 1;
    for (const n of adj.get(k)) {
      indeg.set(n, indeg.get(n) - 1);
      if (indeg.get(n) === 0) queue.push(n);
    }
  }
  return seen === keys.size ? null : "cycle_detected";
}

/**
 * Decompose a won job into subtasks (does not run them — call runJobPlan next).
 * @param {string} jobId
 * @param {Array<{key,title,description?,personaId?,dependsOn?}>} specs
 * @param {object} [opts] { store? }
 */
export function decomposeJob(jobId, specs, opts = {}) {
  const store = opts.store || getDataStore();
  const job = store.jobs.get(jobId);
  if (!job) return { ok: false, error: "job_not_found" };
  if (job.status !== "won") return { ok: false, error: "job_not_won", detail: `job is "${job.status}"` };
  if (job.runId) return { ok: false, error: "already_delegated" };
  if (store.tasks.list((t) => t.jobId === jobId).length) return { ok: false, error: "already_planned" };
  const bad = validatePlan(specs);
  if (bad) return { ok: false, error: "invalid_plan", detail: bad };
  for (const s of specs) {
    if (s.personaId && !getPersona(s.personaId)) return { ok: false, error: "unknown_persona", detail: s.personaId };
  }
  const tasks = specs.map((s) =>
    store.tasks.create({
      jobId,
      key: s.key,
      title: s.title,
      description: s.description ?? null,
      personaId: s.personaId ?? null,
      dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn : [],
      status: "pending",
    }),
  );
  return { ok: true, tasks };
}

function buildSubtaskBrief(job, task, lead) {
  const client = lead?.company || lead?.name || "the client";
  const lines = [`Subtask of the won project "${job.title}" for ${client}.`, "", `Subtask: ${task.title}`];
  if (task.description) lines.push("", task.description);
  lines.push("", "Deliver this subtask in your workspace. Build, run, and verify it before you finish.");
  return lines.join("\n");
}

// Default per-subtask runner: spawn a child run for the subtask and return its outcome.
function makeSubtaskSpawner(store, job, opts) {
  const lead = job.leadId ? store.leads.get(job.leadId) : null;
  return async (task) => {
    const personaId = task.personaId && getPersona(task.personaId) ? task.personaId : pickPersona(task);
    const started = startRun({
      personaId,
      task: buildSubtaskBrief(job, task, lead),
      llm: opts.llm,
      limits: opts.limits,
      keepWorkspace: opts.keepWorkspace,
    });
    store.tasks.update(task.id, { runId: started.runId, assignedPersonaId: personaId });
    const result = await started.done;
    return { outcome: result.outcome, runId: started.runId };
  };
}

/**
 * Execute a job's subtask plan as a DAG: run subtasks whose dependencies are all delivered,
 * in parallel up to maxParallel, propagating failure (a subtask whose dependency failed is
 * blocked). When the plan settles, the job is marked delivered (all subtasks delivered) or
 * failed, and a human is notified.
 * @param {string} jobId
 * @param {object} [opts] { store?, spawn?, notifier?, llm?, limits?, maxParallel?, keepWorkspace? }
 * @returns {{ ok, output?, settled?, error?, detail? }} `settled` resolves when the plan finishes.
 */
export async function runJobPlan(jobId, opts = {}) {
  const store = opts.store || getDataStore();
  const job = store.jobs.get(jobId);
  if (!job) return { ok: false, error: "job_not_found" };
  if (!store.tasks.list((t) => t.jobId === jobId).length) {
    return { ok: false, error: "no_plan", detail: "decompose the job first" };
  }
  if (job.status === "in_progress") return { ok: false, error: "already_running" };

  const maxParallel = opts.maxParallel || config.maxConcurrentRuns;
  const spawn = opts.spawn || makeSubtaskSpawner(store, job, opts);

  store.jobs.update(jobId, { status: "in_progress" });

  const all = () => store.tasks.list((t) => t.jobId === jobId);
  const byKey = (k) => all().find((t) => t.key === k);
  const inFlight = new Map(); // key -> promise

  const tryLaunch = () => {
    for (const t of all()) {
      if (inFlight.size >= maxParallel) break;
      if (t.status !== "pending") continue;
      const deps = (t.dependsOn || []).map(byKey);
      if (deps.some((d) => !d || d.status === "failed" || d.status === "blocked")) {
        store.tasks.update(t.id, { status: "blocked" });
        continue;
      }
      if (!deps.every((d) => d.status === "delivered")) continue; // not ready yet
      store.tasks.update(t.id, { status: "running" });
      const { id, key } = t;
      const p = Promise.resolve()
        .then(() => spawn(byKey(key)))
        .then((res) =>
          store.tasks.update(id, {
            status: res?.outcome === "success" ? "delivered" : "failed",
            runId: res?.runId ?? null,
            runOutcome: res?.outcome ?? null,
          }),
        )
        .catch(() => store.tasks.update(id, { status: "failed", runOutcome: "error" }))
        .finally(() => inFlight.delete(key));
      inFlight.set(key, p);
    }
  };

  const settled = (async () => {
    tryLaunch();
    while (inFlight.size > 0) {
      await Promise.race([...inFlight.values()]);
      tryLaunch();
    }
    // Anything still pending can never become ready (a dependency didn't deliver).
    for (const t of all()) if (t.status === "pending") store.tasks.update(t.id, { status: "blocked" });
    const tasks = all();
    const ok = tasks.every((t) => t.status === "delivered");
    store.jobs.update(jobId, { status: ok ? "delivered" : "failed" });
    await notifyPlanOutcome({ jobId, ok, tasks, store, notifier: opts.notifier });
    return { ok, tasks };
  })();

  return { ok: true, output: { jobId, status: "in_progress", tasks: all() }, settled };
}

async function notifyPlanOutcome({ jobId, ok, tasks, store, notifier }) {
  const title = store.jobs.get(jobId)?.title || jobId;
  const delivered = tasks.filter((t) => t.status === "delivered").length;
  await notifyHuman(
    {
      kind: ok ? "human_decision" : "escalation",
      summary: ok
        ? `Job plan delivered: "${title}" (${tasks.length} subtasks) — ready for human review`
        : `Job plan incomplete: "${title}" — ${delivered}/${tasks.length} subtasks delivered`,
      details: tasks.map((t) => `- [${t.status}] ${t.title}`).join("\n"),
      relatedType: "job",
      relatedId: jobId,
    },
    { store, notifier: notifier || getNotifier() },
  );
}
