---
description: "Task list for Live Preview Pane (Phase 4)"
---

# Tasks: Live Preview Pane (Phase 4)

**Input**: Design documents from `/specs/004-live-preview-pane/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Included. The constitution makes the safety pieces mandatory-to-test: no-secret-passthrough,
single localhost port, bounded lifetime, guaranteed teardown + orphan sweep, single-preview invariant.

**Organization**: By user story (US1 launch, US2 safety, US3 teardown, US4 status/logs). Backend + frontend.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 [P] Add preview config to `server/src/config.js`: `previewImage`, `previewContainerPort` (3000), `previewStartTimeoutMs` (30000), `previewMaxLifetimeMs` (1800000), optional `previewIdleTimeoutMs`
- [X] T002 [P] Add `talentcore-preview-*` note to `.gitignore` if any preview artifacts are written (none expected; skip if N/A)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Command detection, port/readiness, container runner interface, reverse proxy. Blocks all stories.

- [X] T003 [P] Implement `server/src/preview/detect.js` — `detectStartCommand(worktreeRoot)` reading `package.json` scripts (dev → `npm run dev`, else start → `npm start`, else null)
- [X] T004 [P] Implement `server/src/preview/port.js` — `allocatePort()` (free ephemeral host port via `node:net`) and `waitForReady(host, port, timeoutMs)` (TCP/HTTP poll → resolves ready or times out)
- [X] T005 [P] Implement `server/src/preview/containerRunner.js` — real Docker runner: `start({name,worktree,hostPort,ctrPort,command,image})` → `docker run -d --rm --name <name> -v <worktree>:/workspace -w /workspace -p 127.0.0.1:<hostPort>:<ctrPort> -e PORT=<ctrPort> <image> sh -lc "<command>"`; `logs(name)`, `stop(name)` (`rm -f`, idempotent), `sweep(prefix)`; passes NO host env beyond PORT
- [X] T006 Implement `server/src/preview/proxy.js` — `proxyTo(req, res, hostPort)` forwarding to `http://127.0.0.1:<hostPort>` (strip `/preview` prefix) via `node:http`, streaming status/headers/body

**Checkpoint**: building blocks exist and are unit-testable (detect, port, runner iface, proxy).

---

## Phase 3: User Story 1 - Launch and view the agent's app live (Priority: P1) 🎯 MVP

**Goal**: Click Preview → app starts in a sandboxed container → shows running in an iframe.

**Independent Test**: a run produces a tiny web server; click Preview → it renders in the iframe and responds.

### Tests for User Story 1

- [X] T007 [P] [US1] `server/test/previewDetect.test.js` — detectStartCommand returns dev/start/none correctly
- [X] T008 [P] [US1] `server/test/previewManager.test.js` — with a FAKE runner: start → `running` on readiness; start → `failed` on timeout; status/logs exposed (FR-015/017)

### Implementation for User Story 1

- [X] T009 [US1] Implement `server/src/preview/manager.js` — singleton preview: `startPreview(runId,{command})` (detect/override, allocate port, run container, poll readiness → running/failed, ring-buffer logs), `getPreview()`, `stopPreview()`; injectable `containerRunner` (FR-001/002/003/015/016/017)
- [X] T010 [US1] Add endpoints to `server/src/http/server.js`: `POST /runs/:id/preview` (start), `GET /runs/:id/preview` (status), `DELETE /runs/:id/preview` (stop) per contracts; resolve worktree via existing `locateWorktree`
- [X] T011 [US1] Add `GET|POST /preview/*` reverse-proxy route to `server/src/http/server.js` using `proxy.js` → running preview's hostPort; 503 `no_preview_running` when none
- [X] T012 [P] [US1] Add `startPreview/getPreview/stopPreview` to `src/runtime/api.js` (`/api/agent/runs/:id/preview`)
- [X] T013 [US1] Create `src/console/usePreview.js` — preview state + poll `getPreview` while starting/running; `start/stop/refresh` actions; `iframeKey` for refresh
- [X] T014 [US1] Create `src/console/PreviewPanel.jsx` — Start/Stop, status badge, command input (prefilled), iframe `src="/api/agent/preview/"` keyed by `iframeKey`, Refresh button
- [X] T015 [US1] Wire Preview into `src/console/RunConsole.jsx` right pane as a tab (Files | Preview); update `src/console/console.css` for tabs + panel/iframe layout

**Checkpoint**: MVP — start a preview from the UI and see the agent's app running in the iframe.

---

## Phase 4: User Story 2 - Start is explicit, safe, bounded (Priority: P1)

**Goal**: Human-gated start; container isolation; one localhost port; no host secrets; bounded lifetime.

**Independent Test**: confirm only a click starts it; container has one 127.0.0.1 port + workspace mount; no GROQ key inside; auto-stops at lifetime.

### Tests for User Story 2 ⚠️ (mandatory per constitution)

- [X] T016 [P] [US2] `server/test/previewManager.test.js` (extend) — runner args contain ONLY `-e PORT=...` (assert no `GROQ_API_KEY`/host secret), a single `-p 127.0.0.1:` mapping, and `-v <worktree>:/workspace` (FR-006/007/008/010, SC-003/006)
- [X] T017 [P] [US2] `server/test/previewManager.test.js` (extend) — max-lifetime timer auto-stops the preview (FR-011, SC-005)

### Implementation for User Story 2

- [X] T018 [US2] In `server/src/preview/manager.js`: enforce no-host-env (pass only PORT), localhost-only single port, workspace-only mount (delegated to runner args); add the max-lifetime (and optional idle) timer that calls stop (FR-010/011)
- [X] T019 [US2] Confirm there is NO agent tool for preview (registry unchanged) and start is reachable only via the HTTP endpoint/UI; add a comment/assert documenting human-gated start (FR-009, SC-002)

**Checkpoint**: US1 + US2 — preview is sandboxed, secret-free, bounded, human-only.

---

## Phase 5: User Story 3 - Stop cleanly, no orphans (Priority: P1)

**Goal**: Stop tears down fully — on Stop, run-end, and backend shutdown; startup sweep clears orphans.

**Independent Test**: start preview, then Stop / end run / shutdown backend → no container remains, port free.

### Tests for User Story 3 ⚠️ (mandatory per constitution)

- [X] T020 [P] [US3] `server/test/previewManager.test.js` (extend) — `stopPreview` calls runner.stop (idempotent); starting a 2nd preview stops the 1st (single-preview, FR-012/014); startup `sweep(prefix)` invoked (FR-013, SC-004)

### Implementation for User Story 3

- [X] T021 [US3] In `server/src/preview/manager.js`: `stopForRun(runId)` + `stopAll()`; call `runner.sweep('talentcore-preview-')` on manager init (startup orphan cleanup)
- [X] T022 [US3] Hook teardown into lifecycle: `server/src/run/manager.js` calls `preview.stopForRun` on run end; `server/src/http/server.js` (or entry) registers `process.on('exit'|'SIGINT'|'SIGTERM')` → `preview.stopAll()` (FR-013)

**Checkpoint**: US1–US3 — no orphans under any teardown path.

---

## Phase 6: User Story 4 - Status, logs, refresh (Priority: P2)

**Goal**: Clear lifecycle status, readable logs (esp. on failure), refresh to pick up changes.

**Independent Test**: a bad command → `failed` + logs; a good one → change file → Refresh shows update.

### Tests for User Story 4

- [X] T023 [P] [US4] `src/test/usePreview.test.jsx` — state transitions idle→starting→running / →failed; polling stops on terminal (mock fetch)
- [X] T024 [P] [US4] `src/test/previewPanel.test.jsx` — renders starting/running/failed; shows logs; iframe src is the same-origin proxy path; Refresh bumps iframeKey

### Implementation for User Story 4

- [X] T025 [US4] Add a collapsible logs view to `src/console/PreviewPanel.jsx` (from `getPreview` logsTail) and clear failed-state messaging (FR-016/018)
- [X] T026 [US4] Ensure Refresh reloads the iframe (bump `iframeKey`) and document the live-reload-vs-refresh behavior (FR-005)

**Checkpoint**: all four stories functional.

---

## Phase 7: Polish & Cross-Cutting

- [X] T027 [P] `server/test/previewIntegration.test.js` — opt-in (`RUN_INTEGRATION=1`): real container serves a tiny static page; the `/preview/*` proxy returns 200 with body (SC-001)
- [X] T028 [P] Edge states in `PreviewPanel`: no-start-command prompt, port-conflict/failed message, "preview stopped" frame state (spec edge cases, FR-018)
- [X] T029 [P] Update `specs/004-live-preview-pane/quickstart.md` if names/paths changed
- [X] T030 Run `node --test 'server/test/**/*.test.js'` + `npm run test:ui` (all green); walk quickstart with Docker: start a preview, view in iframe, check `docker inspect` env has no secret + one 127.0.0.1 port, Stop → no orphan

---

## Dependencies & Execution Order

- **Setup (P1)** → **Foundational (P2, blocks stories)** → **US1 (P3, MVP)** → **US2 (P4)** → **US3 (P5)** → **US4 (P6)** → **Polish (P7)**.
- T009 (manager) depends on T003/T004/T005 (detect/port/runner). T010/T011 (endpoints/proxy) depend on T009/T006.
- US2/US3 extend the manager (T018/T021) — after T009. US4 frontend (T025/T026) extends the panel (T014).

### Parallel Opportunities

- Setup: T001 ∥ T002. Foundational: T003 ∥ T004 ∥ T005 (T006 independent).
- US1: tests T007 ∥ T008; T012 (api) ∥ backend; T013/T014 after endpoints exist.
- US2 tests T016 ∥ T017; US4 tests T023 ∥ T024; Polish T027/T028/T029 ∥.

---

## Implementation Strategy

**MVP = through T015** (US1): click Preview → sandboxed container → app in the iframe. Validate via
quickstart, then US2 (safety hardening + mandatory tests), US3 (teardown/orphan guarantees), US4
(status/logs/refresh), polish. Although US1 is the demo MVP, the constitution makes US2+US3
(containment, no-secrets, bounded, no-orphans) required before any real use.

## Notes

- Safety tests (no-secret-passthrough, single port, lifetime, teardown, orphan sweep, single-preview)
  are mandatory (constitution).
- Manager takes an injectable container runner so the state machine is tested without Docker.
- The documented deviation (one localhost port vs `--network none`) is recorded in plan Complexity Tracking.
