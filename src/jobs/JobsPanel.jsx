// Jobs panel (Phase D delegation UI). Left: job list + a "new job" form. Right: the selected
// job, its lifecycle actions (win → delegate, or plan + run-plan), and its subtask plan with
// live statuses. Everything is human-gated: a job must be won before it can be delegated/run.
import { useMemo, useState } from "react";
import { useJobs } from "./useJobs.js";
import { INIT_EMPLOYEES, DEPT_ORDER } from "../roster.js";
import "./jobs.css";

const GROUPS = DEPT_ORDER
  .map((dept) => ({ dept, people: INIT_EMPLOYEES.filter((e) => e.dept === dept) }))
  .filter((g) => g.people.length);

function PersonaSelect({ value, onChange, allowAuto }) {
  return (
    <select className="jobs-select" value={value} onChange={(e) => onChange(e.target.value)}>
      {allowAuto && <option value="">Auto (route by role)</option>}
      {GROUPS.map((g) => (
        <optgroup key={g.dept} label={g.dept}>
          {g.people.map((p) => (
            <option key={p.id} value={p.id}>{p.name} — {p.role}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

const PLAN_PLACEHOLDER = `[
  { "key": "design", "title": "Design the API" },
  { "key": "build", "title": "Implement it", "dependsOn": ["design"], "personaId": "sfd" },
  { "key": "qa", "title": "Test it", "dependsOn": ["build"], "personaId": "qa" }
]`;

export default function JobsPanel() {
  const { jobs, selectedId, detail, error, busy, select, createJob, win, delegate, plan, runPlan } = useJobs();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [persona, setPersona] = useState("");
  const [planText, setPlanText] = useState("");
  const [planError, setPlanError] = useState(null);
  const [showPlan, setShowPlan] = useState(false);

  const job = detail?.job;
  const tasks = detail?.tasks || [];

  const submitNew = (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    createJob({ title: title.trim(), description: description.trim() || undefined });
    setTitle("");
    setDescription("");
  };

  const submitPlan = () => {
    setPlanError(null);
    let subtasks;
    try {
      subtasks = JSON.parse(planText);
    } catch {
      setPlanError("Plan must be valid JSON (an array of subtasks).");
      return;
    }
    plan(job.id, subtasks);
    setShowPlan(false);
    setPlanText("");
  };

  return (
    <div className="jobs-panel">
      <aside className="jobs-list">
        <form className="jobs-new" onSubmit={submitNew}>
          <input
            className="jobs-input"
            placeholder="New job title…"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            className="jobs-input"
            placeholder="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <button className="jobs-btn primary" type="submit" disabled={busy || !title.trim()}>Add job</button>
        </form>

        <div className="jobs-items">
          {jobs.length === 0 && <p className="jobs-empty">No jobs yet. Add one, or let the BD agent record leads.</p>}
          {jobs.map((j) => (
            <button
              key={j.id}
              className={`jobs-item ${j.id === selectedId ? "active" : ""}`}
              onClick={() => select(j.id)}
            >
              <span className="jobs-item-title">{j.title}</span>
              <StatusBadge status={j.status} />
            </button>
          ))}
        </div>
      </aside>

      <section className="jobs-detail">
        {error && <div className="jobs-error">{error}</div>}

        {!job && <p className="jobs-empty">Select a job to manage it.</p>}

        {job && (
          <>
            <header className="jobs-detail-head">
              <h2>{job.title}</h2>
              <StatusBadge status={job.status} />
            </header>
            {job.description && <p className="jobs-desc">{job.description}</p>}
            {job.runId && <p className="jobs-meta">Run: <code>{job.runId}</code>{job.assignedPersonaId ? ` · ${job.assignedPersonaId}` : ""}</p>}

            <div className="jobs-actions">
              {job.status === "proposed" && (
                <>
                  <PersonaSelect value={persona} onChange={setPersona} allowAuto />
                  <button className="jobs-btn primary" disabled={busy} onClick={() => win(job.id, persona || undefined)}>
                    Mark won (commit)
                  </button>
                </>
              )}

              {job.status === "won" && (
                <>
                  <PersonaSelect value={persona} onChange={setPersona} allowAuto />
                  <button className="jobs-btn primary" disabled={busy} onClick={() => delegate(job.id, persona || undefined)}>
                    Delegate (single run)
                  </button>
                  {tasks.length === 0
                    ? <button className="jobs-btn" disabled={busy} onClick={() => setShowPlan((s) => !s)}>{showPlan ? "Cancel plan" : "Plan subtasks…"}</button>
                    : <button className="jobs-btn primary" disabled={busy} onClick={() => runPlan(job.id)}>Run plan ({tasks.length})</button>}
                </>
              )}

              {job.status === "in_progress" && <span className="jobs-running">● Working… (auto-refreshing)</span>}
            </div>

            {showPlan && job.status === "won" && tasks.length === 0 && (
              <div className="jobs-planner">
                <textarea
                  className="jobs-textarea"
                  rows={8}
                  placeholder={PLAN_PLACEHOLDER}
                  value={planText}
                  onChange={(e) => setPlanText(e.target.value)}
                />
                {planError && <div className="jobs-error">{planError}</div>}
                <button className="jobs-btn primary" disabled={busy || !planText.trim()} onClick={submitPlan}>Save plan</button>
              </div>
            )}

            {tasks.length > 0 && (
              <div className="jobs-tasks">
                <h3>Subtasks</h3>
                {tasks.map((t) => (
                  <div key={t.id} className="jobs-task">
                    <StatusBadge status={t.status} />
                    <span className="jobs-task-title">{t.title}</span>
                    {t.dependsOn?.length > 0 && <span className="jobs-task-deps">after {t.dependsOn.join(", ")}</span>}
                    {t.assignedPersonaId && <span className="jobs-task-persona">{t.assignedPersonaId}</span>}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function StatusBadge({ status }) {
  return <span className={`jobs-badge st-${status}`}>{status}</span>;
}
