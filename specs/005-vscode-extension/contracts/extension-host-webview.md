# Contract: Extension Host ↔ Webview (postMessage protocol)

The sidebar webview talks to the extension host (and vice versa) via `acquireVsCodeApi().postMessage`.
All side effects (HTTP, file open, terminal write, approval POST) live in the host; the webview is
view-only. The host also consumes the existing backend HTTP/SSE — see backend contracts/.

## Webview → Host

| `type` | Payload | Effect |
|--------|---------|--------|
| `ready` | — | Webview mounted; host responds with `init` (config snapshot + recent runs). |
| `start` | `{ personaId, task, model, autoApprove, limits? }` | Host calls `POST /runs`; on 201 starts the SSE stream. |
| `stop` | — | Host closes the SSE subscription (run continues on the backend). |
| `reopen` | `{ runId }` | Host subscribes to the run's event stream (replays + streams). |
| `decide` | `{ callId, approved }` | Host calls `POST /runs/:id/approvals`. |
| `refresh-recent` | — | Host returns `recent-runs` from workspaceState. |

## Host → Webview

| `type` | Payload | Notes |
|--------|---------|-------|
| `init` | `{ backendUrl, recentRuns, roster }` | Sent on `ready`. |
| `run-state` | partial RunState | Replaces matching fields on the webview side. |
| `event` | TimelineEvent | One backend event (already seq-deduped by host). |
| `approval` | PendingApproval \| null | Set/clear the prompt. |
| `result` | RunResult | Terminal event mirror. |
| `error` | `{ message }` | Backend unreachable, 409, unknown run. |

## Host → Backend (consumes existing contracts)

- `POST {backendUrl}/runs` — start.
- `GET {backendUrl}/runs/:id/events` — SSE stream; host implements a `fetch + ReadableStream` reader
  with `Last-Event-ID` resume and seq-dedupe.
- `POST {backendUrl}/runs/:id/approvals` — Approve/Reject — the ONLY way the extension resolves a gate.
- `GET {backendUrl}/runs/:id` — status/result.

## Side-effect surfaces driven by the host

- **fileDriver** (on `tool_call` `write_file`): open the file in an editor tab and animate its
  current on-disk content (the agent already wrote it). The host MUST NOT write file bytes itself.
- **terminalSink** (on `tool_call`/`tool_result` `run_command`): print the command, stdout, stderr,
  exit code to a Pseudoterminal labeled "Talent Core".
- **approval surface**: the webview prompt + an optional `showInformationMessage` modal. Both submit
  the decision via the host's `POST /runs/:id/approvals` call.

## Hard rules (encode the spec's safety guarantees)

- The webview NEVER calls fetch directly; all network goes through the host.
- The host NEVER writes files or runs commands itself; it only opens what the agent wrote and prints
  output the backend already produced (FR-009/014).
- The host NEVER auto-resolves a gate; only the backend's `autoApprove` skips prompts (FR-013/015).
- All HTTP/SSE targets the local `backendUrl` (FR-017); no external endpoints.
