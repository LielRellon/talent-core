# TalentCore — Cross-Branch Handover (Business-Ops build ⇄ Live-Coding feature)

**Date:** 2026-05-30
**Purpose:** Coordinate two parallel efforts on TalentCore so they converge instead of colliding.

- **This branch (Windows):** turning TalentCore into a multi-agent **business-ops platform** — find jobs, talk to clients, delegate by role, escalate to humans. Currently at *Phase A, Slice 1*.
- **The other branch (Mac):** **live-coding feature** — engineering personas autonomously code with *visible typing* (tutorial-style), a **preview/output panel**, and **git worktree per persona** for isolated workspaces. In progress, not finished.

This doc tells the Mac side what the Windows side is changing, where the two overlap, and the shared contracts we need to agree on.

---

## 0. Current status & how to resume (read me first)

**As of 2026-05-31, the business-ops backend is built through Phase E** (all in draft/human-approved mode, fully unit-tested — 108 pass / 0 fail / 1 skipped):
- **A** role-aware personas + BD persona "Diego Marlowe" (`bd`)
- **A2** file-backed CRM (`server/src/data/store.js`) + CRM tools (`server/src/tools/crm.js`)
- **B** gated, allow-listed `web_fetch` discovery (`server/src/tools/webFetch.js`, `server/src/safety/netPolicy.js`)
- **C** gated, compliant `send_email` + suppression ledger (`server/src/tools/sendEmail.js`, `server/src/email/transport.js`) — transport fails closed; `EMAIL_PROVIDER=console` gives a dry-run for testing
- **E** multi-channel `notify_human` escalation (`server/src/notify/notifier.js`) — Slack/**Discord**/Telegram/SMS/email

**Not done / blocked:** Phase **D** (delegation/orchestration) and **Slice 3** (CRM/leads UI) are BLOCKED on the Mac's answers to the Top-3 questions in §5 (multi-run model + frontend). Tail items: WhatsApp channel, real email provider + domain auth, email reply ingestion, Phase F.

**Pending action (Windows):** an end-to-end test was prepped but NOT run. `.env` has `EMAIL_PROVIDER=console` + `TEAM_EMAIL/EMAIL_FROM=rellonliel46@gmail.com` + an empty `DISCORD_WEBHOOK_URL` to fill. To resume: paste a Discord webhook into `.env`, `npm run start:server` (:8787), open the frontend (`npm run dev`), Run Console → Diego → drive the discover→record→draft→send→notify task.

**If you're Claude on the Mac:** read this whole file + `PROJECT-OVERVIEW.md`. Your main jobs: (1) answer the Top-3 questions in §5 so Windows can unblock Phase D + Slice 3; (2) keep your live-coding changes additive per the contracts in §4 (engineering personas must keep all 4 tools + their current prompt). Nothing here changes how engineering personas behave.

---

## 1. What TalentCore is today (shared baseline)

- Autonomous coding-agent runtime. 12 personas in `server/src/agent/personas.json`.
- **All personas share ONE system prompt** ("autonomous software engineer…") hardcoded in `server/src/agent/loop.js` (`systemPrompt()`), and the **same 4 tools**: `read_file`, `write_file`, `list_dir`, `run_command` (`server/src/tools/registry.js`).
- **Worktree is keyed by RUN, not persona:** `createWorkspace(runId)` → `.worktrees/<runId>`, branch `run/<runId>` (`server/src/sandbox/workspace.js`).
- **Single active run at a time:** `activeRun` global in `server/src/run/manager.js`.
- Generic event bus (`server/src/events/bus.js`) → JSONL store + SSE. Events are `{seq, ts, runId, type, data}`; **new `type`s are additive.**

## 2. What the Windows business-ops build will change

Phased (A→F). Only Slice 1 of Phase A is imminent. **Design rule: additive & backward-compatible** — engineering personas keep their exact current prompt and all 4 tools.

**Phase A, Slice 1 — ✅ DONE (2026-05-30, this branch).** Exactly what was built:
1. **Role-specific system prompts.** New `server/src/agent/prompts.js` with three profiles: `engineering` (current prompt **verbatim** — devs unchanged), `office`, `client_facing` (disclosure + draft-mode + no-commitment rules). `loop.js` now calls `buildSystemPrompt(persona, task, toolNames)`; its old inline `systemPrompt()` is gone. **Missing/unknown `promptProfile` falls back to `engineering`.**
2. **Per-role tool capabilities.** New `server/src/agent/capabilities.js`: `resolveToolNames(persona)` maps a persona's `capabilities` → tool names. `coding` → all 4; `workspace_docs` → read/write/list (no shell); `discovery`/`outreach`/`crm`/`notify` declared but grant **no tools yet**. **A persona with no `capabilities` field still gets all 4 tools (legacy behavior).** `registry.js` gained `toolsForNames(names)`; `llm.js` `createGroqLLM` accepts a `tools` subset (and omits the `tools` field entirely when empty); `manager.js` passes the persona-scoped subset.
3. **New persona `bd`** ("Business Development & Lead Generation", Diego Marlowe) in `personas.json` AND the frontend `src/roster.js` (new `Sales` dept). All other personas tagged with `promptProfile` + `capabilities` (engineering personas → `["coding"]`, unchanged toolset).
4. **Tests:** `server/test/capabilities.test.js`, `server/test/prompts.test.js` (53/55 pass; the 1 failure is a pre-existing Windows symlink test in `pathGuard.test.js`, unrelated; 1 integration test skipped).

> ⚠️ **Mac side — files Slice 1 touched that you may also edit:** `agent/personas.json` (added `promptProfile`+`capabilities` fields + `bd`), `agent/loop.js` (removed inline `systemPrompt()`, now imports `prompts.js`/`capabilities.js`), `tools/registry.js`, `agent/llm.js`, `run/manager.js`, and `src/roster.js`. All changes are additive/backward-compatible — engineering personas keep their exact prompt and all 4 tools.

**Phase A, Slice 2 — ✅ DONE (2026-05-30, this branch).** Business-state store + CRM tools:
- New `server/src/data/store.js` — file-backed repository (one JSON file per collection under `config.dataDir`; new gitignored `data/`). Collections: `leads`, `conversations` (with `addMessage`), `jobs`, `tasks`, `notifications`. **Chose a zero-dep JSON store, not SQLite**, to avoid native deps on Windows+Mac; the repository API hides storage so it can become SQLite/a real DB later. ⚠️ read-modify-write is only safe while ONE run is active — when your multi-run model lands, this store needs locking or a real DB (ties to §4.2/§4.3).
- New `server/src/tools/crm.js` — 6 CRM tools: `crm_record_lead`, `crm_update_lead`, `crm_search_leads`, `crm_get_lead`, `crm_log_outreach`, `crm_record_job`. Internal writes — **not gated**, but audited through dispatch like every tool. Registered in `tools/registry.js` + `tools/dispatch.js`. The `crm` capability now maps to these (so persona `bd` gets them). Outreach is recorded as `draft:true` and is never sent (sending = Phase C).
- `agent/loop.js` ctx now carries `personaId` (CRM author attribution). `config.js` gained `dataDir`.

**Phase B — Discovery — ✅ DONE (2026-05-30, this branch).** Network discovery, safely:
- New `server/src/tools/webFetch.js` — `web_fetch` tool. **Gated (needs human approval) + allow-listed + SSRF-guarded.** Injectable `fetchImpl`, timeout, response size cap, re-validates the final URL after redirects.
- New `server/src/safety/netPolicy.js` — `classifyUrl`/`isPrivateHost`: http(s) only, blocks private/loopback/link-local hosts (incl. cloud metadata 169.254.169.254), host allow-list with subdomain match.
- `safety/gates.js` now refuses off-allowlist/private/bad-scheme `web_fetch` URLs outright and gates allowed ones as `network`. `config.js` gained `discoveryAllowlist` + fetch tuning (env-overridable). `discovery` capability → `["web_fetch"]` (persona `bd` has it).
- **Also fixed two PRE-EXISTING issues that affect both machines:** (1) `server/test/pathGuard.test.js` "rejects symlink escape" now symlinks a *real external dir* so it passes on Windows AND macOS (was failing on Windows); (2) `eslint.config.js` gained a Node-globals block for `server/**` + `*.config.js` (Node files no longer error on `process`/`Buffer`). ⚠️ Remaining `npm run lint` errors are all **frontend** files you likely own — `src/console/useTypingReveal.js`, `src/console/FileViewer.jsx`, `src/TalentCore_v2.jsx`, `src/main.jsx` (react-hooks/set-state-in-effect, unused vars). **Left untouched** to avoid colliding with the live-coding branch — please fix on your side or tell us to.

**Phase C — Outbound email — ✅ DONE (2026-05-30, this branch).** The discover→draft→approve→send loop is now complete:
- New `server/src/tools/sendEmail.js` — `send_email` (GATED, kind `send_email`) + `email_suppress` (internal). `send_email` enforces: suppression check, mandatory AI disclosure (auto-appended), real-transport requirement; on success records a `draft:false` sent message in the thread and marks the lead `contacted`.
- New `server/src/email/transport.js` — pluggable, **fails closed** until a real provider (SMTP/Postmark/SendGrid) + domain auth (SPF/DKIM/DMARC) is configured. Injectable for tests.
- New `suppressions` collection in `server/src/data/store.js` (consent/opt-out ledger, `has`/`add`). `outreach` capability → `["send_email","email_suppress"]`. Config: `emailProvider`/`emailFrom`/`emailDisclosure`.
- Tests: `server/test/sendEmail.test.js`. Suite 94 pass / 0 fail / 1 skipped.

**Phase E — Human escalation — ✅ DONE (2026-05-30, this branch).**
- New `server/src/tools/notifyHuman.js` — `notify_human` tool. Alerts the team when a client wants a live meeting / a human decision is needed. ALWAYS records a durable Notification (backstop), then best-effort delivers over configured channels; returns delivered/failed/skipped. **Not gated** — recipients are CONFIG-driven, never agent-supplied (so an agent/injection can't message arbitrary destinations); still audited.
- New `server/src/notify/notifier.js` — multi-channel dispatcher (Slack webhook, Telegram bot API, SMS via Twilio, email via the Phase-C transport). Each channel `available` only when creds present; unconfigured fails closed; `fetchImpl` injectable.
- `notify` capability → `["notify_human"]`, added to personas `bd` + `cs`. client_facing prompt now instructs using `notify_human` (never self-schedule a meeting). Config: `teamEmail`/`slackWebhookUrl`/`telegram*`/`twilio*`/`teamPhone`. Tests: `notifier.test.js`, `notifyHuman.test.js`. Suite 105 pass / 0 fail / 1 skipped.

**Remaining (not started):** D **delegation/orchestration → REQUIRES the multi-run model (your call, §4.2/§4.3) — the one truly blocked on your Top-3 answers**, F autonomy tuning, plus tail items (WhatsApp channel, email reply ingestion). Slice 3 (CRM/leads UI, frontend) also pending your answers.

## 3. Overlap map

| File / subsystem | Mac (live-coding) | Windows (business-ops) | Note |
|---|---|---|---|
| `agent/personas.json` | adds per-persona workspace/typing config (likely) | adds `capabilities`, prompt profile, `bd` persona | Both edit — keep additive; never remove `id/name/role/persona` |
| `agent/loop.js` `systemPrompt()` | tutorial/narrated coding tweaks (likely) | moves prompt into per-persona profile | Edit the **profile**, not inline, after Slice 1 lands |
| `sandbox/workspace.js` + `run/manager.js` | **per-persona worktrees + concurrent personas (core)** | needs multi-run for Phase D | **Converge on ONE model — see §4** |
| `events/bus.js` + SSE contract | new typing/keystroke event types | new business event types later | Additive; agree a `type` naming convention (§4) |
| `src/console/*` (frontend) | live preview/output panel + typing view | CRM/approval UI later | Coordinate when Windows reaches Phase C+ |

## 4. Proposed shared contracts (need Mac sign-off)

1. **`personas.json` is open/extensible.** Never remove or rename `id`, `name`, `role`, `persona`. Add only optional fields. Proposed additions: `promptProfile` (string), `capabilities` (string[]). Mac adds whatever it needs (e.g. `workspace`, `typingSpeed`) as separate optional fields. → no schema fight.
2. **Worktree isolation key.** Today = `runId`. Decision needed: do we key by `runId`, `personaId`, or `runId+personaId`? Recommendation: a *run belongs to a persona*, worktree stays keyed by `runId`, and concurrency becomes per-run (so N personas = N runs = N worktrees). If Mac needs **persistent** per-persona workspaces across runs, that's a different model — flag it.
3. **Multi-run model is owned by whoever lands first.** Both sides need to break the single `activeRun` global. **Mac is already doing this** for concurrent personas — so Mac should own the multi-run/worktree design, and Windows' Phase D will build on it rather than inventing a parallel one. Mac: please document the chosen run/worktree model here when ready.
4. **Event `type` namespacing.** Avoid clashes: live-coding events prefixed (e.g. `editor.keystroke`, `editor.diff`, `preview.update`); business events prefixed (e.g. `lead.found`, `outreach.draft`, `notify.sent`). Keep the existing core types (`thought`, `tool_call`, `tool_result`, `status`, `result`, `approval_request`, …) unchanged.

## 5. Open questions for the Mac side

**Top 3 (these gate the Windows persona refactor — please answer first):**

1. **Worktree key & lifetime.** Does the live-coding feature key workspaces by `runId`, `personaId`, or `runId+personaId`? And are persona workspaces **persistent across runs** or **fresh per run**? (Biggest one — it defines the shared multi-run model in §4.2/§4.3.)
2. **Does it edit `loop.js`'s `systemPrompt()` or the `personas.json` schema?** If yes, exactly how — so the Windows persona refactor merges cleanly (it moves the prompt into a per-persona profile and adds `capabilities`).
3. **Does it touch `tools/registry.js` or the 4 tools?** Windows will filter tools by capability and **engineering personas must keep all four** — confirming this avoids both branches reworking the same file.

**Also useful:**

- Is the live-coding work on a branch off `main`? When does it merge? (Determines rebase order.)
- What new event types does the typing/preview stream emit? (For the `type` namespacing in §4.4.)
- What is its concurrency model — how is the single `activeRun` global replaced?

## 6. TL;DR for the Mac assistant

Windows is making personas **role-aware** (per-role prompts + tools) and adding a sales persona, all **additive** — your engineering personas keep their current prompt and 4 tools, so live-coding is unaffected functionally. The one thing we must NOT design twice is the **multi-run / per-persona-worktree model** — you're building it, so you own it; please record the model in §4 so the Windows Phase D delegation work builds on yours.
