# Contract: Preview API (new)

Backend endpoints for the human-gated, sandboxed preview, consumed via the `/api/agent` proxy.
At most one preview at a time. No agent tool maps to these — start is human-only.

## `POST /runs/:id/preview`

Start (or restart) the preview for a run's workspace. Human-initiated.

- **Body**: `{ "command"?: string }` — omit to use the detected command; required if none detected.
- **202/200**: `{ status: "starting", command, hostPort, url: "/api/agent/preview/" }`
- **400**: `{ error: "no_start_command" }` — none detected and none supplied.
- **404**: `{ error: "workspace_unavailable" }`
- Starting while a preview runs stops the old one first (single-preview invariant, FR-014).

## `GET /runs/:id/preview`

Poll status/logs.

- **200**: `{ status, command, url, hostPort, startedAt, logsTail: string[], error? }`
  where `status ∈ starting|running|failed|stopped|idle`.
- The frontend polls this while `starting`/`running`.

## `DELETE /runs/:id/preview`  (also accept `POST /runs/:id/preview/stop`)

Stop the preview.

- **200**: `{ status: "stopped" }` — idempotent (ok even if already stopped).

## `GET|POST /preview/*`  (reverse proxy — the iframe target)

Forward to the running preview container: strip `/preview`, proxy to
`http://127.0.0.1:<hostPort>/<rest>`, streaming the response (headers, body, status).

- Returns the proxied app's response when a preview is `running`.
- **503**: `{ error: "no_preview_running" }` when none is running.
- The browser reaches this same-origin as `/api/agent/preview/...` (Vite proxy → backend).

## Guarantees (encode the spec's safety requirements)

- The container is launched with workspace-only mount + a single `127.0.0.1`-bound published port +
  `-e PORT` only (no host secrets). (FR-006/007/008/010)
- Preview is bounded (max lifetime/idle) and auto-stopped; teardown on stop/run-end/backend-exit;
  startup sweep removes orphans. (FR-011/013)
- A start command that never serves resolves to `failed` within the start timeout. (FR-017)

## Frontend usage (`src/runtime/api.js`)

| Function | Calls |
|----------|-------|
| `startPreview(runId, command?)` | `POST /api/agent/runs/:id/preview` |
| `getPreview(runId)` | `GET /api/agent/runs/:id/preview` |
| `stopPreview(runId)` | `DELETE /api/agent/runs/:id/preview` |
| (iframe) | `src = /api/agent/preview/` |
