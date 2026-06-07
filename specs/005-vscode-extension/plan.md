# Implementation Plan: VS Code Extension (Phase 5)

**Branch**: `005-vscode-extension` | **Date**: 2026-05-27 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/005-vscode-extension/spec.md`

## Summary

A VS Code extension under `extension/` that drives the Talent Core agent visibly inside the editor:
an Activity Bar sidebar (webview) hosts the start form, live event timeline, approval prompt and
result; a fileDriver opens each `write_file` target in a real editor tab and reveals its current
on-disk content progressively (presentation only — disk is the source of truth); a Pseudoterminal
prints each `run_command`'s command, streamed output, and exit code; gated decisions go to the
existing backend approvals endpoint. The extension is a thin **client** — no backend changes, no host
secrets, local-only network, and the agent remains the only writer of files.

## Technical Context

**Language/Version**: JavaScript ESM, Node ≥ 20 (the VS Code extension host).  
**Primary Dependencies**: VS Code Extension API (`vscode` module, provided by host). Build: `esbuild`
(bundle to `extension/out/extension.js`) + `@vscode/vsce` (package `.vsix`). `@types/vscode` for
editor autocomplete only. Built-in `fetch` (Node ≥ 18) for HTTP/SSE; no SDK.  
**Storage**: None new — extension reads from the backend; recent-run ids stored in
`vscode.ExtensionContext.workspaceState` for convenience.  
**Testing**: `node:test` for pure logic — runState reducer, SSE line parser, fileDriver chunker
invariants. VS Code integration tests (`@vscode/test-electron`) deferred (heavy); manual quickstart
covers the editor flow.  
**Target Platform**: VS Code ≥ 1.85 (engines.vscode). Local install only (`.vsix`).  
**Project Type**: Web application + a separate VS Code extension package consuming it.  
**Performance Goals**: New events visible within ~2s (SC-001/002); typing reveal smooth and
interruptible (SC-002); output channel never blocks the extension host (SC-004).  
**Constraints**: No backend changes (FR-016). Local network only — default `http://localhost:8787`
(FR-017). The extension never writes files (FR-009/SC-003); never overwrites unsaved user edits
(FR-010); never bypasses gates (FR-013/014). Gap-free SSE resume via `Last-Event-ID` + `seq` dedupe
(FR-005/SC-006).  
**Scale/Scope**: Single local user, one run at a time. Small-to-moderate event counts per run.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

The extension adds no agent capability and no tool execution — a new **UI surface** over the agent.

| Principle | Compliance |
|-----------|------------|
| I. Sandbox-First Safety (NON-NEGOTIABLE) | The extension never writes files or runs commands itself; it only opens files the agent already wrote and prints output the agent already produced. The backend's sandbox + path-guard + Docker isolation are unchanged. |
| II. Explicit Tool Contracts | The agent's closed tool set is unchanged. The extension is a client; there is no extension-side side effect that becomes an agent capability. |
| III. Human-in-the-Loop Gates | **Strengthened**: the editor surface is *the* place a human approves a gated action. Decisions are POSTed to the existing approvals endpoint — the extension MUST NEVER auto-resolve a gate (only the backend's `autoApprove` config skips prompts). |
| IV. Observable Agent Loop | **Directly served**: the sidebar renders the full event stream; finished runs reconstruct from the stored event log; the on-disk file outcome equals the agent's write. |
| V. Bounded Autonomy | Unchanged. Limits stay backend-enforced; the extension passes them through. |
| Tech/Security: secrets | The extension reads no host env / secrets; the Groq key never enters the extension code path. Network calls are local-only by default (FR-017). |

**Result**: PASS. The single binding rule into design: the extension MUST never write a file or
execute a command on its own (FR-009/014). Unit tests enforce the on-disk-equals-write invariant
and gap-free resume.

## Project Structure

### Documentation (this feature)

```text
specs/005-vscode-extension/
├── plan.md · spec.md · research.md · data-model.md · quickstart.md
├── contracts/
│   └── extension-host-webview.md   # webview ↔ extension-host postMessage protocol
└── checklists/requirements.md
```

### Source Code (repository root)

```text
extension/
├── package.json                 # NEW: vscode engines, contributes (views, commands, config), scripts
├── tsconfig.json or jsconfig.json (jsconfig only — JS project, @types/vscode for hints)
├── esbuild.config.js            # NEW: bundle src/extension.js → out/extension.js (cjs, external: vscode)
├── README.md
├── src/
│   ├── extension.js             # activate(): register sidebar view, output channel, terminal sink, commands
│   ├── sidebar/
│   │   └── SidebarProvider.js   # WebviewViewProvider — loads webview HTML, postMessage wiring
│   ├── agent/
│   │   ├── api.js               # startRun / getRun / decideApproval against backendUrl/runs/...
│   │   └── stream.js            # fetch-based SSE consumer (no EventSource in host) + Last-Event-ID resume
│   ├── editor/
│   │   ├── fileDriver.js        # open file in editor + progressive reveal toward DISK content
│   │   └── terminalSink.js      # Pseudoterminal: prints commands + streamed output + exit code
│   ├── state/
│   │   └── runState.js          # pure reducer (mirrors web useRun) — testable with node:test
│   └── webview/
│       ├── index.html           # bundled into out/webview/index.html
│       ├── main.js              # vanilla JS UI (no React) — dispatches via acquireVsCodeApi()
│       └── main.css
└── test/
    ├── runState.test.js         # reducer transitions + seq-dedupe (FR-005/SC-006)
    ├── sseParser.test.js        # data:/id: line parser; resume from Last-Event-ID
    └── fileDriverChunk.test.js  # chunker terminal state equals target byte-for-byte (FR-009/SC-003)
```

**Structure Decision**: A fully separate `extension/` package (its own `package.json`, build, test).
The bundled extension is a single `out/extension.js` CommonJS file with `vscode` external; the
webview ships its own bundled HTML/JS/CSS as resources. Pure logic (`state/`, fileDriver chunker,
SSE parser) lives outside `vscode` API and is unit-tested with `node:test`. The editor-interaction
surfaces (`SidebarProvider`, `fileDriver`, `terminalSink`) are thin glue exercised via the manual
quickstart and (later) `@vscode/test-electron`.

## Notes

- **Animation source of truth = disk.** fileDriver reads disk after the backend's `write_file` has
  landed, then drives a reveal whose final state equals that disk content — the animation never
  alters real bytes (FR-009).
- **No EventSource in the extension host.** A small `fetch + ReadableStream` reader parses SSE
  frames and supports `Last-Event-ID`; tested via `sseParser.test.js`.
- **Approvals are not auto-resolved.** The extension posts decisions; only the backend's
  `autoApprove` skips prompts (Principle III).
