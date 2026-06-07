# TalentCore — Project Overview

> A team of AI employees that find work, win it, do it, and know when to call in a human.

_Last updated: 2026-05-30_

---

## 1. The big picture

TalentCore is an **AI workforce platform**. Instead of a single chatbot, it runs a roster of
role-specialized AI "employees" — a project manager, engineers, a recruiter, marketing, support,
an accountant, and (newly) business development — that collaborate to run real work end to end.

The long-term vision is a system that can:

1. **Find jobs/clients** across freelance marketplaces, job boards, professional networks, and inbound channels.
2. **Communicate** with those clients and employers (always disclosing it is an AI assistant).
3. **Win and acquire** the work, with humans approving every commitment.
4. **Delegate** each won job to the right AI persona by role.
5. **Escalate to real humans** — by email, SMS, Slack, or WhatsApp/Telegram — the moment a client
   wants a live audio/video meeting or any human decision is needed.

In short: **automate the top of the funnel and the busywork; keep humans on the decisions that matter.**

## 2. Where it is today

TalentCore today is an **autonomous coding-agent runtime** — strong foundations, narrow surface:

- 12 personas, but they currently share one "software engineer" system prompt and the same 4 sandboxed
  tools (`read_file`, `write_file`, `list_dir`, `run_command`).
- Each run executes in an **isolated git worktree**; every step is logged to an event stream and is replayable.
- Robust safety machinery: a closed tool allow-list, an audited dispatch choke point, human-in-the-loop
  approval gates, and bounded limits (iterations, tokens, wall-clock, files touched).

These foundations — gates, audit log, bounded autonomy, workspace isolation — are exactly what a
trustworthy AI workforce needs. The work ahead is to **broaden the surface** (real role specialization,
external communication, orchestration) **without weakening the safety core.**

## 3. Goals & objectives

**Primary goal:** turn a single-purpose coding runtime into a **multi-agent business-operations platform**
that can run a services business's outreach-to-delivery pipeline with humans supervising, not operating.

**Objectives:**

- **Role-real personas** — each persona has its own prompt and its own tool set, not cosmetic labels.
- **Lead-to-delivery pipeline** — discover → qualify → converse → win → delegate → deliver, with durable state.
- **Human-in-the-loop by default** — nothing goes out to the world, and no commitment is made, without approval.
- **Trustworthy & lawful** — always disclose AI; respect platform terms; honor anti-spam/consent law; full audit trail.
- **Observable & resumable** — every action streamed, logged, and replayable (already a core strength).

## 4. Operating principles

1. **Humans on decisions, AI on legwork.** Agents propose; humans commit (prices, scope, contracts, meetings).
2. **Always disclose.** Every client-facing message identifies the sender as an AI assistant for the company.
3. **Gate everything outbound.** Any action that reaches the outside world defaults to requiring approval.
4. **Prefer official APIs over scraping.** Where a platform forbids automation, a human stays in the loop.
5. **Untrusted input is untrusted.** Job posts and client replies never auto-trigger an outbound action
   (prompt-injection defense).
6. **Additive, phased delivery.** Ship thin vertical slices; never break what already works.

## 5. Roadmap (phased)

Each phase is independently shippable. Early phases run in **draft mode** — agents do the work, humans
review before anything sends — which is useful immediately and carries none of the sending/legal risk.

| Phase | Theme | Outcome |
|-------|-------|---------|
| **A** | Foundation | Role-specific prompts & tools, persistent lead/conversation data model, new Business-Development persona. Draft mode only. |
| **B** | Discovery | A `web_search`/`fetch` capability over official sources; the BD agent finds & qualifies leads into the CRM. |
| **C** | Outbound (gated) | `send_email` behind approval, domain auth, suppression/consent ledger, disclosure; two-way reply threads. |
| **D** | Delegation | An orchestrator routes won jobs to role personas; requires a multi-run model (see note). |
| **E** | Escalation | `notify_human` over email / SMS / Slack / WhatsApp-Telegram when a client wants a live meeting. |
| **F** | Autonomy tuning | Selectively pre-authorize proven-safe actions; analytics. |

> **Currently at:** Phase A, Slice 1 — making personas role-aware + adding the BD persona (additive, no external sending).

## 6. Parallel workstream (coordination)

A separate **live-coding feature** is being built (on Mac): engineering personas that code with visible,
tutorial-style typing, a preview/output panel, and a git worktree per persona. It overlaps with this build
on persona configuration and — most importantly — the **multi-run / per-persona-worktree model** (this build's
Phase D). Coordination details and shared contracts live in [`HANDOVER-business-ops.md`](HANDOVER-business-ops.md).

## 7. Safety & compliance posture (why we build it this way)

- **Disclosure:** always — aligns with EU AI Act / bot-disclosure laws.
- **Anti-spam / privacy:** CAN-SPAM, CASL, GDPR for email; **TCPA** means SMS is for notifying _us_, never cold outreach.
- **Platform terms:** LinkedIn/Upwork etc. restrict automated scraping & messaging — use APIs, keep humans in the loop.
- **Contract formation:** an AI must not bind the company; commitments are human-approved.
- **Security:** credentials isolated from the model; external content treated as hostile.

## 8. Tech at a glance

- **Backend:** Node.js ≥ 20 (ESM); LLM via Groq chat-completions tool-calling; Node built-ins; isolated git worktrees;
  event bus → JSONL store → SSE.
- **Frontend:** React 19 + Vite 8 — run console, live event view, workspace file viewer.
- **Planned additions:** a persistent datastore (SQLite to start) for leads/conversations/jobs; gated capability
  tools for web, email, messaging, and human notification.
