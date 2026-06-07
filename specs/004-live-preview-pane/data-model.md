# Phase 1 Data Model: Live Preview Pane

In-memory backend state + frontend view models. No new persistence.

## Preview (backend, singleton)

| Field | Type | Notes |
|-------|------|-------|
| `runId` | string | The run whose workspace is being served. |
| `status` | enum | `starting` → `running` \| `failed`; `running` → `stopped`. |
| `command` | string | The start command used (detected or user-supplied). |
| `hostPort` | number | Allocated localhost port the container publishes to. |
| `containerName` | string | `talentcore-preview-<runId>` — tracked for teardown. |
| `url` | string | Same-origin iframe path: `/api/agent/preview/`. |
| `startedAt` | ISO ts | For lifetime accounting. |
| `logs` | string[] | Ring buffer (capped) of container output. |
| `error` | string \| null | Failure reason when `status = failed`. |

**State transitions**:
- `start()` → allocate port → launch container → `starting`; poll readiness:
  - serves before start-timeout → `running`
  - timeout / container exits → `failed` (with logs)
- `stop()` / lifetime / run-end / shutdown → `rm -f` container → `stopped` (idempotent).
- Invariant: at most one Preview object exists; `start()` while present stops the old one first.

## ContainerRunner (injectable interface)

| Method | Contract |
|--------|----------|
| `start({ name, worktree, hostPort, ctrPort, command, image })` | launch detached; argv MUST contain only `-e PORT=...` (no host secrets). Returns a handle. |
| `logs(name)` | stream/poll container output. |
| `stop(name)` | `rm -f`; idempotent (no error if absent). |
| `sweep(prefix)` | remove any leftover containers whose name starts with `prefix` (startup orphan cleanup). |

Real impl shells Docker; tests inject a fake.

## StartCommand detection

`detectStartCommand(worktreeRoot)` → `{ command, source }` where `source ∈ {dev, start, none}`:
- `package.json` has `scripts.dev` → `npm run dev`
- else `scripts.start` → `npm start`
- else → `null` (UI requires a user command)

## Frontend view models

### PreviewState (usePreview)

| Field | Type | Notes |
|-------|------|-------|
| `status` | enum | `idle` \| `starting` \| `running` \| `failed` \| `stopped`. |
| `command` | string | Editable; prefilled from backend detection. |
| `url` | string \| null | Same-origin iframe src when running. |
| `logs` | string[] | Tail shown in the collapsible log view. |
| `error` | string \| null | Failure message. |
| `iframeKey` | number | Bumped by Refresh to force-reload the iframe. |

Polling: while `starting`/`running`, poll `GET /runs/:id/preview` for status/logs; stop polling on
terminal states.

## Limits / config (added to config.js)

| Key | Default | Purpose |
|-----|---------|---------|
| `previewImage` | `node:20-alpine` | container image (reuse agent image) |
| `previewContainerPort` | `3000` | injected as `PORT` |
| `previewStartTimeoutMs` | `30000` | starting → failed if not serving |
| `previewMaxLifetimeMs` | `1800000` (30 min) | auto-stop ceiling |
| `previewIdleTimeoutMs` | optional | auto-stop if unused |
