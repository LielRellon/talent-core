# Implementation Plan: Live Preview Pane (Phase 4)

**Branch**: `004-live-preview-pane` | **Date**: 2026-05-27 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/004-live-preview-pane/spec.md`

## Summary

Add a human-started, sandboxed live preview: the backend launches the agent's web app from a run's
worktree inside a long-running Docker container with a single localhost-bound published port, reverse-
proxies it through the backend so the browser can iframe it same-origin, streams its logs, and tears
it down reliably (on stop, run-end, backend exit, and a bounded lifetime). The frontend adds a Preview
panel (Start/Stop, status, command override, iframe, refresh, logs). At most one preview at a time.
No host secrets enter the preview; the agent cannot start a preview (human-gated).

## Technical Context

**Language/Version**: Node.js ≥ 20 (backend, ESM) + React 19 / Vite 8 (frontend, existing).  
**Primary Dependencies**: Docker CLI (long-running detached container, `-p 127.0.0.1:host:ctr`); Node
built-ins (`node:child_process`, `node:http`, `node:net` for port alloc/readiness). No new npm deps —
the reverse proxy uses `node:http`. Frontend: existing React + `fetch`; an `<iframe>`.  
**Storage**: None new. Reads the run's worktree (live via run manager `workspacePath`, finished via
`.worktrees/<id>`). Logs held in an in-memory ring buffer.  
**Testing**: `node:test` with an INJECTED fake container runner (no real Docker in unit tests) for the
preview state machine, command detection, single-preview invariant, teardown/orphan sweep, and
no-secret-passthrough. Vitest for `usePreview` + `PreviewPanel`. One opt-in real-Docker integration test.  
**Target Platform**: Local dev; Docker daemon running. Vite proxies `/api/agent` → backend :8787.  
**Performance Goals**: Click→interactive preview < ~15s for a small app (excl. dependency install)
(SC-001); readiness polling resolves running/failed within a bounded start timeout (FR-017).  
**Constraints**: Container isolation reused (FR-006); exactly one localhost-bound port (FR-007);
workspace-only mount (FR-008); human-gated start (FR-009); no host env/secrets (FR-010); bounded
lifetime + guaranteed teardown + startup orphan sweep (FR-011/013); ≤1 preview (FR-014).  
**Scale/Scope**: One user, one run, one preview; small web apps that honor `PORT`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

This phase stretches Principle I the most (a long-running process + a network port). Compliance:

| Principle | Compliance |
|-----------|------------|
| I. Sandbox-First Safety (NON-NEGOTIABLE) | Preview runs in a Docker container bound ONLY to the run's worktree (`-v <worktree>:/workspace`), never on the host. The sole network exposure is one published port **bound to 127.0.0.1** (`-p 127.0.0.1:<host>:<ctr>`); no other host reach. The agent's `run_command` keeps `--network none` — only the preview, a human-initiated action, gets a port. **Justified exception** (see Complexity Tracking). |
| II. Explicit Tool Contracts | No new AGENT tool — preview is a backend/UI capability, not an agent capability. The agent's closed tool set is unchanged; it cannot start a preview. |
| III. Human-in-the-Loop Gates | Starting a long-running server is outward-facing and is **only** triggered by an explicit human click (FR-009). The agent never starts it. |
| IV. Observable Agent Loop | Unchanged. Preview status/logs are observable to the user; preview is outside the agent loop. |
| V. Bounded Autonomy | Preview has a hard max lifetime/idle timeout and is auto-stopped (FR-011); guaranteed teardown on stop/run-end/exit + startup orphan sweep (FR-013). Bounded like agent runs. |
| Secrets | The container receives only `PORT`; the host env (incl. `GROQ_API_KEY`) is NOT passed (FR-010). A test asserts the spawn args contain no secret. |

**Result**: PASS, with one justified deviation recorded below (the preview's single published port vs
the agent's `--network none`).

## Complexity Tracking

| Deviation | Why needed | Why the stricter default is insufficient |
|-----------|------------|------------------------------------------|
| Preview container publishes one localhost-bound port (agent commands use `--network none`) | A preview's whole purpose is to serve the app to the user's browser; that requires a reachable port | `--network none` cannot serve anything. Mitigations keep it safe: single port, bound to 127.0.0.1, workspace-only mount, no host secrets, human-gated, bounded lifetime, guaranteed teardown. |

## Project Structure

### Documentation (this feature)

```text
specs/004-live-preview-pane/
├── plan.md · spec.md · research.md · data-model.md · quickstart.md
├── contracts/
│   └── preview-api.md     # start/stop/status endpoints + the /preview/* reverse proxy
└── checklists/requirements.md
```

### Source Code (repository root)

```text
server/src/
├── preview/
│   ├── manager.js          # NEW: single-preview lifecycle: start/stop/get, state machine,
│   │                       #      lifetime timer, log ring buffer; injectable container runner
│   ├── containerRunner.js  # NEW: real Docker impl (run -d, -p 127.0.0.1:h:c, -e PORT, logs, rm -f);
│   │                       #      + startup sweep of leftover talentcore-preview-* containers
│   ├── detect.js           # NEW: detectStartCommand(worktreeRoot) from package.json (dev>start)
│   ├── port.js             # NEW: allocate a free host port (node:net), TCP/HTTP readiness poll
│   └── proxy.js            # NEW: reverse-proxy a request to http://127.0.0.1:<hostPort> (node:http)
├── run/manager.js          # MODIFIED: on run end/cleanup, call preview.stopForRun(runId)
├── http/server.js          # MODIFIED: POST/GET/DELETE /runs/:id/preview; GET|* /preview/* proxy
└── index?/shutdown         # MODIFIED: process exit/SIGINT/SIGTERM → preview.stopAll()

server/test/
├── previewDetect.test.js   # detectStartCommand: dev/start/none
├── previewManager.test.js  # state machine w/ fake runner: running/failed/stop/lifetime/single/orphan;
│                           # asserts NO host secret in runner args (FR-010)
└── previewIntegration.test.js # opt-in (RUN_INTEGRATION=1): real container serves, proxy returns 200

src/
├── runtime/api.js          # MODIFIED: startPreview/stopPreview/getPreview
└── console/
    ├── usePreview.js       # NEW: preview state + polling while starting/running
    ├── PreviewPanel.jsx    # NEW: Start/Stop, status badge, command input, iframe, refresh, logs
    ├── RunConsole.jsx      # MODIFIED: right pane gets Files | Preview tabs
    └── console.css         # MODIFIED: preview panel + tab styles

src/test/
├── usePreview.test.jsx     # state transitions (mock fetch)
└── previewPanel.test.jsx   # renders start/running/failed/logs; iframe src = same-origin proxy path
```

**Structure Decision**: All preview backend logic under `server/src/preview/`, with the Docker
specifics isolated in `containerRunner.js` behind an injectable interface so the manager's state
machine (the safety-critical part) is unit-tested without Docker. The reverse proxy (`proxy.js`) makes
the preview same-origin for the iframe via the existing `/api/agent` Vite proxy → no CORS, no new
exposure. Frontend mirrors Phase 3: a focused `usePreview` hook + a `PreviewPanel`, added as a tab in
the existing right pane.

## Notes on the reverse proxy

The iframe loads `/api/agent/preview/` (same-origin via Vite). Backend `GET|POST /preview/*` strips the
prefix and forwards to `http://127.0.0.1:<hostPort>/*`, streaming the response. HMR websockets are a
nice-to-have; if not proxied, the manual **Refresh** control (reload the iframe) satisfies FR-005.
