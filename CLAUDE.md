# TalentCore Development Guidelines

Auto-generated from all feature plans. Last updated: 2026-06-01

## Active Technologies
- JavaScript (ES2022), React 19, Vite 8 (existing app, ESM) + React 19 + react-dom (existing); browser `EventSource` + `fetch` (built-in). (002-run-console-ui)
- None added in the browser. Run history/replay comes from the backend's stored logs. (002-run-console-ui)
- Node.js ≥ 20 (backend, ESM) + React 19 / Vite 8 (frontend, existing). + Backend: Node built-ins (`node:fs`, `node:path`) + existing `pathGuard`, (003-workspace-file-viewer)
- Reads the run's git worktree on disk (live runs via the run manager's `workspacePath`; (003-workspace-file-viewer)
- Node.js ≥ 20 (backend, ESM) + React 19 / Vite 8 (frontend, existing). + Docker CLI (long-running detached container, `-p 127.0.0.1:host:ctr`); Node (004-live-preview-pane)
- None new. Reads the run's worktree (live via run manager `workspacePath`, finished via (004-live-preview-pane)
- JavaScript ESM, Node ≥ 20 (the VS Code extension host). + VS Code Extension API (`vscode` module, provided by host). Build: `esbuild` (005-vscode-extension)
- None new — extension reads from the backend; recent-run ids stored in (005-vscode-extension)

- Node.js ≥ 20 (ESM; `package.json` already `"type": "module"`) + Groq Chat Completions API (tool-calling); Node built-ins (`node:child_process`, (001-agent-runtime-core)

## Project Structure

```text
src/
tests/
```

## Commands

# Add commands for Node.js ≥ 20 (ESM; `package.json` already `"type": "module"`)

## Code Style

Node.js ≥ 20 (ESM; `package.json` already `"type": "module"`): Follow standard conventions

## Recent Changes
- 005-vscode-extension: Added JavaScript ESM, Node ≥ 20 (the VS Code extension host). + VS Code Extension API (`vscode` module, provided by host). Build: `esbuild`
- 004-live-preview-pane: Added Node.js ≥ 20 (backend, ESM) + React 19 / Vite 8 (frontend, existing). + Docker CLI (long-running detached container, `-p 127.0.0.1:host:ctr`); Node
- 003-workspace-file-viewer: Added Node.js ≥ 20 (backend, ESM) + React 19 / Vite 8 (frontend, existing). + Backend: Node built-ins (`node:fs`, `node:path`) + existing `pathGuard`,


<!-- MANUAL ADDITIONS START -->
<!-- MANUAL ADDITIONS END -->
