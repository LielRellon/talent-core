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
