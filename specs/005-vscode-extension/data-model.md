# Phase 1 Data Model: VS Code Extension

In-memory view models inside the extension host (and inside the webview). No new persistence besides
last-N run ids in `ExtensionContext.workspaceState`.

## RunState (extension host, mirrors web `useRun`)

Pure reducer state — unit-tested.

| Field | Type | Notes |
|-------|------|-------|
| `runId` | string \| null | Current/opened run id. |
| `status` | enum | `idle` \| `running` \| `awaiting-approval` \| `completed` \| `failed` \| `halted`. |
| `connection` | enum | `connecting` \| `open` \| `reconnecting` \| `closed` (SSE state). |
| `events` | TimelineEvent[] | Accumulated in `seq` order. |
| `lastSeq` | number | Highest seq applied; for dedupe on resume. |
| `pendingApproval` | PendingApproval \| null | Set on `approval_request`, cleared on `approval_decision`/APPROVAL_SENT. |
| `result` | RunResult \| null | Set on terminal `result` event. |
| `error` | string \| null | User-facing error (backend unreachable, unknown run). |
| `activeRunConflict` | boolean | 409 `run_in_progress` flag. |

State invariants (mirror web):
- `EVENT(e)` with `e.seq <= lastSeq` ⇒ ignore (dedupe / gap-free resume).
- `pendingApproval` cleared ONLY by `approval_decision` from the backend or an explicit
  `APPROVAL_SENT` action — never on its own (FR-013/014).

## TimelineEvent

Backend event envelope.

| Field | Type | Notes |
|-------|------|-------|
| `seq` | number | Order + dedupe key. |
| `ts` | string | ISO timestamp. |
| `type` | enum | `status\|thought\|tool_call\|tool_result\|approval_request\|approval_decision\|limit\|refusal\|error\|result`. |
| `data` | object | Per-type payload. |

## PendingApproval

`{ callId: string, action: string, reason: string }` — the gated action awaiting a decision.

## RunResult

`{ outcome: "success"|"failure"|"halted", reason, filesChanged: string[], summary, iterations, tokensUsed, durationMs }`.

## StartRunInput (sidebar form → host)

| Field | Type | Notes |
|-------|------|-------|
| `personaId` | string | Required. |
| `task` | string | Required, non-empty. |
| `model` | string | "auto" \| model id. |
| `autoApprove` | boolean | Default false. |
| `limits` | object | Optional `{ maxIterations?, maxTokens?, maxWallClockMs?, maxFilesTouched? }`. |

## EditorFile (fileDriver internal state)

| Field | Type | Notes |
|-------|------|-------|
| `absPath` | string | Resolved from the run's worktree + event's relative path. |
| `target` | string | Disk content read after the agent's write landed (animation target). |
| `revealed` | number | Number of chars currently shown via WorkspaceEdit. |
| `playing` | boolean | True until `revealed === target.length` or interrupted. |

Invariant on completion: the editor's document text equals `target` exactly; the on-disk content is
unchanged (the agent wrote it). If the doc is dirty on arrival, no animation runs (FR-010).

## CommandChannel (terminalSink state)

| Field | Type | Notes |
|-------|------|-------|
| `commands` | { command, stdout, stderr, exitCode? }[] | Append-only history for the active run. |

Rendered to a Pseudoterminal labeled "Talent Core".

## RecentRun (workspaceState)

`{ runId: string, personaId: string, task: string, endedAt?: string }` — capped at 10, most recent first.

## Configuration (`vscode.workspace.getConfiguration("talentcore")`)

| Key | Default | Purpose |
|-----|---------|---------|
| `backendUrl` | `http://localhost:8787` | Where to find the agent runtime (FR-017). |
| `typingSpeed` | `8` | Chars revealed per animation tick. |
| `showTerminal` | `true` | Auto-show the Talent Core terminal on first `run_command`. |
