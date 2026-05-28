# Phase 0 Research: Live Preview Pane

Decisions resolved from the input, the existing sandbox design, and the constitution.

## 1. Sandboxed long-running preview (the Principle I tension)

- **Decision**: Run the preview as a detached Docker container bound to the run's worktree, with a
  single published port bound to localhost:
  `docker run -d --rm --name talentcore-preview-<runId> -v <worktree>:/workspace -w /workspace
   -p 127.0.0.1:<hostPort>:<ctrPort> -e PORT=<ctrPort> <image> sh -lc "<startCommand>"`.
- **Rationale**: Reuses the agent's container isolation (workspace-only mount). A preview must serve a
  port to be viewable, so — unlike `run_command` which stays `--network none` — the preview publishes
  exactly ONE port, bound to `127.0.0.1` so it is never reachable off-host. This is the documented,
  justified deviation in the plan's Complexity Tracking.
- **Alternatives considered**: Run on host (violates Principle I); `--network none` (cannot serve);
  publish on `0.0.0.0` (would expose to the LAN — rejected, localhost-only).

## 2. No host secrets in the preview

- **Decision**: Pass only `-e PORT=<ctrPort>`. Do NOT forward the host environment; never pass
  `GROQ_API_KEY` or any host secret. A unit test asserts the runner's argv contains no secret.
- **Rationale**: FR-010 / SC-006. The preview only needs to know which port to bind.

## 3. Human-gated start (no agent capability)

- **Decision**: Preview start is a backend endpoint triggered by a UI click. There is NO agent tool
  for it; the agent's closed tool set is unchanged.
- **Rationale**: FR-009 / Principle III — a long-running server is outward-facing; only a human starts it.

## 4. Start-command detection

- **Decision**: `detectStartCommand(worktreeRoot)` reads `package.json` `scripts`, preferring `dev`
  then `start` (`npm run <name>`). If neither exists, return null → the UI requires a user command.
  Apps are expected to bind `process.env.PORT` (we inject `PORT`); documented in quickstart.
- **Rationale**: Covers the common Node case with minimal magic; explicit override handles the rest.
- **Alternatives considered**: Sniffing frameworks (brittle); always requiring manual command (worse UX).

## 5. Host port allocation + readiness

- **Decision**: Allocate a free host port via `node:net` (bind to 0 → OS-assigned, release, reuse).
  Container port is a fixed convention (`3000`) passed as `PORT`. After launch, poll the host port
  (TCP connect, then optional HTTP GET) until it accepts a connection → `running`, or a start timeout
  (e.g. 30s) elapses → `failed` (FR-017).
- **Rationale**: Deterministic running/failed resolution; no infinite "starting".
- **Alternatives considered**: Fixed host port (conflicts); parsing logs for "listening" (fragile).

## 6. Reverse proxy for same-origin iframe

- **Decision**: Backend `GET|POST /preview/*` strips the prefix and forwards to
  `http://127.0.0.1:<hostPort>/*` via `node:http`, streaming the response. The iframe `src` is
  `/api/agent/preview/` (same-origin through the Vite proxy).
- **Rationale**: Iframing an arbitrary localhost port cross-origin is unreliable and pierces the
  single-origin model; proxying keeps it same-origin and routes all preview traffic through the
  backend (one controlled choke point). HMR websockets are a nice-to-have (upgrade handling); if not
  proxied, the manual Refresh covers updates (FR-005).
- **Alternatives considered**: iframe directly to `http://127.0.0.1:<port>` (cross-origin issues,
  exposes the raw port to page JS); a separate proxy server (more moving parts).

## 7. Bounded lifetime + guaranteed teardown + orphan sweep

- **Decision**: A max-lifetime timer (e.g. 30 min) and optional idle timeout auto-stop the preview.
  `stop` = `docker rm -f <name>` (idempotent). Teardown is triggered on: explicit Stop, run end (run
  manager calls `preview.stopForRun`), and backend exit (`process.on('exit'|'SIGINT'|'SIGTERM')`).
  On startup, sweep and `rm -f` any leftover `talentcore-preview-*` containers.
- **Rationale**: FR-011/013, SC-004/005 — no orphans, always bounded.
- **Alternatives considered**: Rely on `--rm` only (doesn't cover a crashed backend leaving the
  container; the startup sweep + signal handlers close that gap).

## 8. Single preview invariant

- **Decision**: The manager holds at most one preview. Starting while one runs either stops the old
  one first or refuses with a clear message (chosen: stop-then-start for smoother UX), never two.
- **Rationale**: FR-014; matches the single-run model.

## 9. Testing without Docker

- **Decision**: The manager takes an injectable `containerRunner` ({ start, stop, logs, sweep }). Unit
  tests pass a fake that simulates readiness/timeout/crash, so the state machine, single-preview rule,
  lifetime auto-stop, teardown, orphan sweep, and no-secret-passthrough are all tested without Docker.
  One opt-in integration test (`RUN_INTEGRATION=1`) starts a real tiny static server container and
  curls the proxy.
- **Rationale**: Safety-critical logic is deterministically tested; real-Docker path is smoke-tested.
