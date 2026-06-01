# Phase 0 Research: VS Code Extension

Decisions resolved from the input + the existing backend + VS Code's extension model. No open clarifications.

## 1. Language & build

- **Decision**: Plain JavaScript ESM with `esbuild` bundling `extension/src/extension.js` to a single
  CJS `out/extension.js` (with `vscode` external). `@types/vscode` provides editor hints; no TS
  compile step. `.vsix` produced by `@vscode/vsce package`.
- **Rationale**: Matches the project's JS-only stance; smallest toolchain. CJS is what VS Code loads
  at the extension entrypoint; bundling pulls in our own ESM modules without runtime overhead.
- **Alternatives**: TypeScript (extra build, not justified); webpack (slower, heavier than esbuild).

## 2. Sidebar UI shape

- **Decision**: A `WebviewViewProvider` registered in an Activity Bar view container. The webview's
  HTML/JS/CSS is hand-rolled vanilla JS (no React) — small dispatcher that listens for postMessages
  and renders Start form, Timeline, Approval, Result, RecentRuns.
- **Rationale**: Keeps the bundle tiny and the surface inspectable; no framework needed for a single
  reactive view.
- **Alternatives**: React in the webview (extra ~150kB for marginal gain); TreeView (good for the
  files list but not for the rich event timeline).

## 3. SSE in the extension host

- **Decision**: A tiny consumer built on Node 18+ `fetch` + `ReadableStream`. Parses `id:` and
  `data:` lines, dispatches a JSON event per `data:`, tracks `lastEventId` and reconnects with the
  `Last-Event-ID` header. Same `seq` dedupe rule as the web client.
- **Rationale**: The extension host has no `EventSource`. A 60-line consumer is enough and is testable
  by feeding chunked strings to its line parser.
- **Alternatives**: `eventsource` npm package (adds a dep + browser semantics we don't need).

## 4. Driving the editor — the safety-critical decision

- **Decision**: On every `write_file` event the fileDriver:
  1. waits briefly so the backend's write lands on disk (we trust the agent is the writer),
  2. opens `vscode.Uri.file(<absPath>)` via `openTextDocument` + `showTextDocument`,
  3. reads the document's **on-disk** text as the target,
  4. **if the doc is dirty (unsaved user edits) → skip animation** and leave VS Code's normal
     "file changed on disk" handling to the user (FR-010),
  5. otherwise applies a sequence of `WorkspaceEdit`s that progressively replace the doc's content
     with growing prefixes of the target, ending with content === target.
- **Rationale**: The animation is presentation only; the source of truth stays on disk (the agent's
  actual write). End-state equality is a tested invariant (FR-009 / SC-003). Skipping when dirty
  honors FR-010. Editing through the document API (not raw disk) keeps tab state coherent.
- **Alternatives**: Char-stream via decorations (looks fancier but doesn't reflect real content);
  Writing chunks to disk ourselves (violates FR-009 — extension would become a writer).

## 5. Command output surface

- **Decision**: A single `vscode.Pseudoterminal` "Talent Core" terminal. On each `tool_call`
  `run_command`, write a labeled line (`$ <cmd>`); on each `tool_result`, write stdout, stderr, and
  the exit code (color-coded via ANSI). Pseudoterminal is non-blocking and gives a real terminal feel.
- **Rationale**: Better UX than an OutputChannel (ANSI, scrollback, copy/paste); cheap to keep open.
- **Alternatives**: OutputChannel (works but plain text); spawn a real shell (against FR-009/014 —
  the extension would be running commands).

## 6. Approvals

- **Decision**: When an `approval_request` arrives, the webview shows an Approve/Reject prompt; the
  extension also fires a `vscode.window.showInformationMessage(...)` modal with the same buttons.
  Either path POSTs the decision to the backend approvals endpoint.
- **Rationale**: Two equivalent surfaces; both call the same backend choke point — no auto-resolve.
- **Alternatives**: Only the webview (works but easy to miss when sidebar is collapsed); only the
  modal (loses the rich context the sidebar shows).

## 7. Configuration

- **Decision**: `talentcore.backendUrl` (default `http://localhost:8787`), `talentcore.typingSpeed`
  (chars per tick), `talentcore.showTerminal` (default true). Read via `workspace.getConfiguration`.
- **Rationale**: Smallest set the spec requires. Local-only network is the default; users can change
  the URL if they run the backend elsewhere — still their network, no external endpoints contacted by
  the extension itself.

## 8. Persistence

- **Decision**: Recent-run ids stored in `ExtensionContext.workspaceState` (last 10). Everything else
  reconstructs from the backend's stored event log on reopen.
- **Rationale**: The backend already persists; the extension only remembers ids for convenience.

## 9. Activation

- **Decision**: Activation events: `onView:talentcore.sidebar`, `onCommand:talentcore.start`,
  `onCommand:talentcore.reopen`. No `onStartupFinished` to avoid slowing VS Code launch.
- **Rationale**: Smallest activation footprint; the extension only wakes when the user invokes it.

## 10. Testing

- **Decision**: `node:test` for `runState` reducer (mirrors the web reducer tests), the SSE line
  parser, and the fileDriver chunker (asserts terminal state byte-for-byte equals the target — this
  is the on-disk-equals-write invariant). VS Code integration via `@vscode/test-electron` is
  documented as a follow-up; manual quickstart covers the editor flow.
- **Rationale**: Keeps the test surface light and deterministic; the safety-critical invariant has a
  unit test.
