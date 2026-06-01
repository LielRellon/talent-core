---
description: "Task list for VS Code Extension (Phase 5)"
---

# Tasks: VS Code Extension (Phase 5)

**Input**: Design documents from `/specs/005-vscode-extension/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Included. The constitution makes these mandatory: the **on-disk-equals-write** invariant
(FR-009/SC-003) and **gap-free SSE resume** (FR-005/SC-006). Both are unit-tested with `node:test`.

**Organization**: By user story (US1 sidebar, US2 file driving, US3 commands, US4 approvals,
US5 result/reopen). All under `extension/`.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Create `extension/` directory with subdirs `src/{sidebar,agent,editor,state,webview}` and `test/`
- [X] T002 Create `extension/package.json` — VS Code engines (≥1.85), contributes (viewsContainers, views, configuration, commands), activationEvents (`onView:talentcore.sidebar`, `onCommand:talentcore.start`, `onCommand:talentcore.reopen`), `main: ./out/extension.js`; devDeps `@types/vscode`, `@vscode/vsce`, `esbuild`; npm scripts `build` (esbuild bundle) + `test` (node --test)
- [X] T003 [P] Create `extension/jsconfig.json` + `extension/esbuild.config.js` (bundle `src/extension.js` → `out/extension.js`, format=cjs, platform=node, external:vscode; bundle webview assets → `out/webview/*`)
- [X] T004 [P] Add `"build:ext"` script to root `package.json` (`cd extension && npm install && node esbuild.config.js && npx @vscode/vsce package --out talentcore.vsix`); add `extension/out`, `extension/node_modules`, `extension/*.vsix` to root `.gitignore`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Pure logic + clients every story needs. No vscode-API surface here so unit tests run.

- [X] T005 [P] Implement `extension/src/state/runState.js` — pure reducer mirroring web `useRun` (initialState + reducer): START_PENDING/FAILED, CONNECTION, EVENT with seq-dedupe, APPROVAL_SENT, OPEN_RUN, MERGE_FILES, RESET; tracks events/lastSeq/pendingApproval/result/activeRunConflict
- [X] T006 [P] Implement `extension/src/agent/api.js` — `startRun(body)`, `getRun(id)`, `decideApproval(id,callId,approved)` against `talentcore.backendUrl`/runs/...; typed errors for 400/404/409 (e.g. `run_in_progress`)
- [X] T007 [P] Implement `extension/src/agent/stream.js` — `subscribeRun(runId, baseUrl, {onEvent,onConnection})` using `fetch + ReadableStream`; parses `id:` and `data:` lines; tracks `lastEventId`; reconnects on disconnect with `Last-Event-ID` header; returns `close()` (FR-005, SC-006)

**Checkpoint**: reducer + clients exist and are unit-testable.

---

## Phase 3: User Story 1 - Drive the agent from a VS Code sidebar (Priority: P1) 🎯 MVP

**Goal**: Activity Bar icon → sidebar with start form → live event timeline streams into the webview.

**Independent Test**: backend up, install .vsix, click icon, submit task → timeline populates and ends with a result.

### Tests for User Story 1

- [X] T008 [P] [US1] `extension/test/runState.test.js` — reducer accumulates events in seq order, ignores `seq <= lastSeq` (resume dedupe), pendingApproval set/clear rules, result sets terminal status
- [X] T009 [P] [US1] `extension/test/sseParser.test.js` — feeding chunked `id:`/`data:` lines yields ordered parsed events; emits `lastEventId` for reconnect

### Implementation for User Story 1

- [X] T010 [US1] Implement `extension/src/extension.js` — `activate()`: register the view container + sidebar provider, create `OutputChannel('Talent Core')`, register commands (`talentcore.start/stop/reopen`); `deactivate()` cleanup
- [X] T011 [US1] Implement `extension/src/sidebar/SidebarProvider.js` — `WebviewViewProvider`; load `out/webview/index.html`, wire postMessage protocol (per contracts), forward backend events into the webview
- [X] T012 [P] [US1] Implement `extension/src/webview/index.html` + `extension/src/webview/main.js` + `extension/src/webview/main.css` — vanilla JS sidebar UI: Start form (employee picker from roster + task + model + auto-approve + limits), Timeline, ApprovalPrompt, ResultPanel, RecentRuns list; uses `acquireVsCodeApi().postMessage`
- [X] T013 [US1] Wire the run lifecycle in `extension.js`/`SidebarProvider.js`: on `start` → `api.startRun` → `stream.subscribeRun` → forward each event to the webview AND update the host reducer; on backend 409 surface activeRunConflict
- [X] T014 [US1] Persist last 10 runIds to `ExtensionContext.workspaceState`; load on `ready` message; allow Reopen

**Checkpoint**: MVP — sidebar drives a live run end-to-end.

---

## Phase 4: User Story 2 - Watch files open and "type" inside the real editor (Priority: P1)

**Goal**: write_file events open editor tabs and reveal content progressively; end state = on-disk = agent's write; dirty docs are never overwritten.

**Independent Test**: a run writes a file → editor tab opens, content animates, final doc text == disk == agent's content.

### Tests for User Story 2 ⚠️ (mandatory — on-disk-equals-write invariant)

- [X] T015 [P] [US2] `extension/test/fileDriverChunk.test.js` — `planReveal(target, speed)` produces a sequence of growing prefixes ending exactly equal to `target` (byte-for-byte); switching target mid-stream yields the new target end-state; empty target stays empty (FR-009, SC-003)

### Implementation for User Story 2

- [X] T016 [US2] Implement `extension/src/editor/fileDriver.js` — on `write_file` event: resolve abs path (via run's workspacePath, fetched from `GET /runs/:id`), `openTextDocument(uri)` + `showTextDocument` (preserveFocus:false), read on-disk content as target; if doc dirty → skip animation (FR-010); else apply chunked `WorkspaceEdit`s replacing content with growing prefixes, ending at exact target; cancellable on tab change
- [X] T017 [US2] Wire fileDriver into `SidebarProvider`/event router: only the `tool_call write_file` after the corresponding `tool_result ok` (so disk has the bytes) triggers the driver; track active drives + cancel on tab switch (FR-008)

**Checkpoint**: US1 + US2 — editor visibly drives.

---

## Phase 5: User Story 3 - See command output stream into VS Code (Priority: P1)

**Goal**: Each `run_command` appears in a Talent Core terminal with the command, streamed output, exit code.

**Independent Test**: a run invokes a command → terminal shows `$ <cmd>`, output, then exit code.

### Implementation for User Story 3

- [X] T018 [US3] Implement `extension/src/editor/terminalSink.js` — single VS Code `Pseudoterminal` (window.createTerminal with a Pseudoterminal); methods `printCommand(cmd)`, `printOutput(stdout/stderr)`, `printExit(code)`; ANSI-color exit lines (green=0, red=non-zero); auto-show on first call when `talentcore.showTerminal=true`
- [X] T019 [US3] Wire terminalSink into the event router: on `tool_call run_command` → printCommand; on `tool_result` for run_command → printOutput + printExit (FR-011/012)

**Checkpoint**: US1+US2+US3 — full editor experience.

---

## Phase 6: User Story 4 - Approve gated actions in-editor (Priority: P1)

**Goal**: Gated action → in-editor Approve/Reject; run paused until decided; auto-approve skips prompt.

**Independent Test**: trigger a gated action without auto-approve → prompt blocks until decision.

### Implementation for User Story 4

- [X] T020 [US4] In webview (`main.js`/`main.css`): render the ApprovalPrompt with Approve/Reject buttons when an `approval` message arrives; clicking posts `decide` to the host
- [X] T021 [US4] In `extension.js`/`SidebarProvider.js`: on `approval_request` event also fire `vscode.window.showInformationMessage(action, {modal:true}, "Approve","Reject")` and POST the decision via `api.decideApproval`; the host MUST NEVER auto-resolve (FR-013/014); in auto-approve mode skip both prompts and label the timeline accordingly (FR-015)

**Checkpoint**: US1–US4 — human-in-the-loop preserved on the editor surface.

---

## Phase 7: User Story 5 - Final result & reopen (Priority: P2)

**Goal**: Result view on completion; Reopen replays a finished run from storage.

**Independent Test**: finish a run → outcome/reason/files shown; click in recent list → timeline replays.

### Implementation for User Story 5

- [X] T022 [US5] In webview: render ResultPanel on `result` (outcome / reason / filesChanged) + show recent runs list updated from `init`/`refresh-recent`
- [X] T023 [US5] In host: on `reopen` message, `stream.subscribeRun(runId, baseUrl)` — backend replays the persisted log then closes; the host pipes events into the webview reducer the same way as live

**Checkpoint**: all five stories functional.

---

## Phase 8: Polish & Cross-Cutting

- [X] T024 [P] Error handling: backend-unreachable → in-sidebar message + Retry; 409 `run_in_progress` → offer Reopen the active run; show `vscode.window.showErrorMessage` for fatal extension errors (FR-018)
- [X] T025 [P] Configuration: implement `talentcore.backendUrl`, `talentcore.typingSpeed`, `talentcore.showTerminal` and react to `onDidChangeConfiguration`
- [X] T026 [P] Activity Bar icon: ship an SVG (or codicon ref) for the view container; add it to `package.json` contributes
- [X] T027 [P] Update `specs/005-vscode-extension/quickstart.md` if any names/paths changed during build
- [X] T028 Build the `.vsix` (`npm run build:ext`) and walk the quickstart: install the vsix, run a task that writes a file + runs a command + triggers a gated action; verify on-disk content matches, terminal shows output, approval prompt blocks, sidebar shows result
- [X] T029 Run `cd extension && npm test` (all green) — reducer + SSE parser + fileDriver chunker

---

## Dependencies & Execution Order

- **Setup (P1)** → **Foundational (P2, blocks stories)** → **US1 (P3, MVP)** → **US2 (P4)** → **US3 (P5)** → **US4 (P6)** → **US5 (P7)** → **Polish (P8)**.
- T013 wiring depends on T005/T006/T007/T010/T011. T016 (fileDriver) depends on T010/T011. T020 (webview approval) extends T012. T022/T023 extend T011/T012.

### Parallel Opportunities

- Setup: T003 ∥ T004. Foundational: T005 ∥ T006 ∥ T007.
- US1 tests: T008 ∥ T009; webview assets (T012) ∥ host wiring after the provider exists.
- Polish: T024 ∥ T025 ∥ T026 ∥ T027.

---

## Implementation Strategy

**MVP = through T014** (US1 sidebar + live timeline). Validate via the quickstart, then layer US2
(file driving), US3 (commands), US4 (approvals), US5 (result/reopen), polish.

## Notes

- Constitution-mandated unit tests: **fileDriver chunker invariant** (FR-009/SC-003) and **gap-free
  SSE resume** (FR-005/SC-006). Both run without VS Code.
- The extension NEVER writes files or runs commands itself — every side effect comes from the agent
  through the backend (FR-009/014). Approval decisions ONLY via the backend approvals endpoint.
- VS Code integration tests (`@vscode/test-electron`) are deferred; manual quickstart covers the editor flow.
