# Quickstart: VS Code Extension

## Build & install

```bash
# 1. Start the backend (Docker daemon up, GROQ_API_KEY in .env)
npm run start:server     # :8787

# 2. Build + package the extension
npm run build:ext        # produces extension/talentcore.vsix

# 3. Install in VS Code
code --install-extension extension/talentcore.vsix
# (or: VS Code → Extensions → "..." → Install from VSIX...)
```

## Drive a run inside VS Code

1. Click the **Talent Core** icon in the Activity Bar → sidebar opens.
2. Pick an employee, type a task, choose model / auto-approve / limits if desired, click **Start**.
3. The sidebar shows the live event timeline.
4. When the agent writes a file, VS Code opens an editor tab for it and types the content out.
5. When the agent runs a command, the **Talent Core** terminal appears with the command, output, and
   exit code.
6. If a gated action is proposed, an Approve/Reject prompt appears (both in the sidebar and as a VS
   Code modal). Decide; the run continues or drops it.
7. On completion, the sidebar shows outcome / reason / files changed. Reopen the run later from the
   recent-runs list.

## Verify the safety properties

- **No extension-side writes**: while a run is in progress, the only filesystem changes in the
  worktree are exactly what `write_file` events report.
- **Dirty file**: open one of the agent's target files BEFORE the next write, type a char (mark it
  dirty). Trigger another write; VS Code shows its normal "file changed on disk" prompt — your
  unsaved edits are not overwritten by the extension (FR-010).
- **Approvals**: a gated task without auto-approve never proceeds until you click Approve.
- **Local-only**: the extension's only network target is `talentcore.backendUrl` (default
  `http://localhost:8787`).

## Configure

`Settings → Extensions → Talent Core`:
- **Backend URL** (`talentcore.backendUrl`) — default `http://localhost:8787`.
- **Typing speed** — chars revealed per tick.
- **Show terminal** — auto-show the Talent Core terminal on first command.

## Tests

```bash
cd extension && npm test     # node:test: runState reducer, SSE parser, fileDriver chunker invariant
```

Manual: the quickstart above is the integration walk-through. VS Code integration tests via
`@vscode/test-electron` are a deferred follow-up.
