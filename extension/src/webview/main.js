// Webview UI for the Talent Core sidebar — vanilla JS, no framework.
// Renders Start form, Timeline, Approval prompt, Result, Recent runs.
// Talks to the extension host only via postMessage (no fetch here).
(function () {
  const vscode = acquireVsCodeApi();

  let model = {
    backendUrl: "http://localhost:8787",
    roster: [],
    recentRuns: [],
    state: {
      runId: null, status: "idle", connection: "closed", events: [],
      lastSeq: -1, pendingApproval: null, result: null, error: null, activeRunConflict: null,
    },
  };
  // Form state preserved across renders.
  const form = { personaId: "sfe", task: "", model: "auto", autoApprove: false, limits: {} };

  const root = document.getElementById("root");
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (v === false || v == null) continue;
      else if (k === "checked" || k === "value" || k === "disabled") el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) el.append(k.nodeType ? k : document.createTextNode(k));
    return el;
  };

  function render() {
    root.replaceChildren();
    if (model.state.status === "idle") return root.append(renderStart(), renderRecent());
    root.append(renderStatusBar(), model.state.pendingApproval ? renderApproval() : null,
      renderTimeline(),
      model.state.result ? renderResult() : null,
      isTerminal(model.state.status) ? h("button", { class: "secondary", onclick: () => { form.task = ""; model.state = { ...model.state, status: "idle" }; render(); } }, "Start another run") : null,
    );
  }

  function isTerminal(s) { return s === "completed" || s === "failed" || s === "halted"; }

  function renderStart() {
    const departments = {};
    for (const p of model.roster) (departments[p.dept] ||= []).push(p);
    const opts = [];
    for (const dept of Object.keys(departments)) {
      opts.push(h("optgroup", { label: dept },
        ...departments[dept].map((p) => h("option", { value: p.id, selected: form.personaId === p.id }, `${p.name} — ${p.role}`))));
    }
    return h("section", { class: "section" },
      h("h2", {}, "Start a run"),
      h("label", {},
        h("span", {}, "Employee"),
        h("select", { onchange: (e) => (form.personaId = e.target.value) }, ...opts),
      ),
      h("label", {},
        h("span", {}, "Task"),
        h("textarea", {
          placeholder: "e.g. Create src/email.js with isValidEmail and a passing node:test, then run the test.",
          oninput: (e) => (form.task = e.target.value),
        }, form.task || ""),
      ),
      h("label", {},
        h("span", {}, "Model"),
        h("select", { onchange: (e) => (form.model = e.target.value) },
          h("option", { value: "auto", selected: form.model === "auto" }, "Auto — balanced"),
          h("option", { value: "llama-3.3-70b-versatile", selected: form.model === "llama-3.3-70b-versatile" }, "Llama 3.3 70B — quality"),
          h("option", { value: "llama-3.1-8b-instant", selected: form.model === "llama-3.1-8b-instant" }, "Llama 3.1 8B — fast"),
        ),
      ),
      h("label", { class: "checkbox" },
        h("input", { type: "checkbox", checked: form.autoApprove, onchange: (e) => (form.autoApprove = e.target.checked) }),
        "Auto-approve gated actions",
      ),
      h("button", {
        onclick: () => {
          if (!form.task.trim()) return;
          vscode.postMessage({ type: "start", payload: { personaId: form.personaId, task: form.task.trim(), model: form.model, autoApprove: form.autoApprove } });
        },
      }, "Start run"),
      model.state.error ? h("p", { class: "error" }, model.state.error) : null,
    );
  }

  function renderRecent() {
    if (!model.recentRuns?.length) return h("p", { class: "muted" }, "No previous runs yet.");
    return h("section", { class: "section" },
      h("h2", {}, "Recent runs"),
      h("ul", { class: "recent-runs" },
        ...model.recentRuns.map((r) =>
          h("li", { onclick: () => vscode.postMessage({ type: "reopen", payload: { runId: r.runId } }) },
            `${r.runId.slice(0, 8)} · ${r.personaId || ""} · ${r.endedAt ? "done" : "in progress"}`)),
      ),
    );
  }

  function renderStatusBar() {
    const s = model.state;
    return h("section", { class: `section statusbar s-${s.status}` },
      h("span", { class: "status-dot" }),
      h("strong", {}, statusLabel(s.status)),
      s.runId ? h("span", { class: "muted" }, `run ${s.runId.slice(0, 8)}`) : null,
      s.connection !== "open" && s.connection !== "closed" ? h("span", { class: "muted" }, s.connection) : null,
      h("span", { style: "flex:1" }),
      h("button", { class: "secondary", onclick: () => vscode.postMessage({ type: "stop" }) }, "Stop watching"),
    );
  }

  function statusLabel(s) {
    return { idle: "Idle", running: "Running", "awaiting-approval": "Awaiting approval", completed: "Completed", failed: "Failed", halted: "Halted" }[s] || s;
  }

  function renderApproval() {
    const p = model.state.pendingApproval;
    return h("section", { class: "section approval" },
      h("h3", {}, "⚠ Approval needed"),
      h("div", {}, h("code", {}, p.action)),
      h("div", { class: "muted" }, `Reason: ${p.reason}`),
      h("div", { class: "approval-actions" },
        h("button", { class: "btn-approve", onclick: () => vscode.postMessage({ type: "decide", payload: { callId: p.callId, approved: true } }) }, "Approve"),
        h("button", { class: "btn-reject", onclick: () => vscode.postMessage({ type: "decide", payload: { callId: p.callId, approved: false } }) }, "Reject"),
      ),
    );
  }

  function renderTimeline() {
    return h("section", { class: "section timeline" },
      h("h2", {}, "Timeline"),
      ...model.state.events.map(renderEvent),
    );
  }

  function renderEvent(e) {
    const t = e.type;
    const cls = `ev ev-${t}`;
    let body;
    switch (t) {
      case "status": body = h("span", {}, `status → `, h("strong", {}, e.data.status)); break;
      case "thought": body = h("span", { class: "ev-thought" }, e.data.text || ""); break;
      case "tool_call": body = h("div", {}, h("code", { class: "ev-tool" }, e.data.name), h("pre", { class: "ev-output" }, JSON.stringify(e.data.args || {}, null, 2))); break;
      case "tool_result": body = h("div", {}, e.data.ok ? "ok" : h("span", { class: "ev-err" }, "error: " + (e.data.error || "")),
        e.data.output != null ? h("pre", { class: "ev-output" }, typeof e.data.output === "string" ? e.data.output : JSON.stringify(e.data.output, null, 2)) : null); break;
      case "approval_request": body = h("span", {}, "approval requested: ", h("strong", {}, e.data.action), ` (${e.data.reason})`); break;
      case "approval_decision": body = h("span", {}, `approval ${e.data.approved ? "granted" : "denied"}`); break;
      case "limit": body = h("span", { class: "ev-limit" }, `limit reached: ${e.data.kind} (${e.data.value})`); break;
      case "refusal": body = h("span", { class: "ev-err" }, `refused: ${e.data.action} — ${e.data.reason}`); break;
      case "error": body = h("span", { class: "ev-err" }, `error: ${e.data.message}`); break;
      case "result": body = h("span", {}, `result: `, h("strong", {}, e.data.outcome), ` — ${e.data.reason}`); break;
      default: body = h("pre", { class: "ev-output" }, JSON.stringify(e.data));
    }
    return h("div", { class: cls }, h("span", { class: "ev-type" }, t), body);
  }

  function renderResult() {
    const r = model.state.result;
    return h("section", { class: `section result ${r.outcome}` },
      h("h2", {}, r.outcome.toUpperCase()),
      h("div", {}, r.reason),
      h("div", { class: "result-files" }, `Files changed (${(r.filesChanged || []).length}):`),
      h("ul", { class: "result-files" }, ...(r.filesChanged || []).map((f) => h("li", {}, h("code", {}, f)))),
    );
  }

  window.addEventListener("message", (ev) => {
    const m = ev.data;
    switch (m.type) {
      case "init":
        model = { ...model, backendUrl: m.payload.backendUrl, roster: m.payload.roster || [], recentRuns: m.payload.recentRuns || [] };
        render();
        break;
      case "state":
        model.state = m.payload;
        render();
        break;
      case "recent-runs":
        model.recentRuns = m.payload || [];
        render();
        break;
      case "error":
        model.state = { ...model.state, error: m.payload?.message || "error" };
        render();
        break;
    }
  });

  vscode.postMessage({ type: "ready" });
})();
