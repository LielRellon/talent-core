// Opens each agent-written file in a real editor tab and animates its on-disk content
// (the agent's actual write) as a growing prefix. NEVER writes file bytes itself — the
// agent is the only writer (FR-009). NEVER overwrites unsaved user edits (FR-010).
import * as vscode from "vscode";
import * as path from "node:path";
import { planReveal } from "./chunker.js";

const ANIM_INTERVAL_MS = 30;

export class FileDriver {
  constructor({ resolveWorkspace, typingSpeed }) {
    this.resolveWorkspace = resolveWorkspace;
    this.typingSpeed = typingSpeed;
    /** callId → { runId, relPath, content } pending the matching tool_result. */
    this.pending = new Map();
    /** Map<docUri, { stop(): void }> active animations, cancellable on tab switch. */
    this.active = new Map();
    this._sub = vscode.window.onDidChangeActiveTextEditor((ed) => {
      // Cancel any animation whose target is NOT the now-active editor.
      for (const [uri, ctl] of this.active) if (!ed || ed.document.uri.toString() !== uri) ctl.stop();
    });
  }

  reset() {
    for (const ctl of this.active.values()) ctl.stop();
    this.active.clear();
    this.pending.clear();
  }

  /** Queue a write to be played AFTER the matching tool_result confirms disk has it. */
  queueWrite(runId, callId, relPath, content) {
    this.pending.set(callId, { runId, relPath, content });
  }

  /** Called on every tool_result; if it matches a pending write_file (ok=true), play. */
  resolveQueued(callId, ok) {
    const p = this.pending.get(callId);
    if (!p) return;
    this.pending.delete(callId);
    if (!ok) return; // backend reported error; don't open
    this._play(p.runId, p.relPath, p.content).catch(() => {});
  }

  async _play(runId, relPath, expectedContent) {
    const workspaceRoot = await this.resolveWorkspace(runId);
    if (!workspaceRoot) return;
    const abs = path.join(workspaceRoot, relPath);
    const uri = vscode.Uri.file(abs);

    let doc;
    try { doc = await vscode.workspace.openTextDocument(uri); }
    catch { return; } // file not on disk yet → skip; the user can click it later in the explorer

    // FR-010: respect unsaved user edits — never overwrite. Open the tab so the user
    // sees the file changed on disk; VS Code's native prompt handles the rest.
    if (doc.isDirty) {
      await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false });
      return;
    }

    const target = doc.getText(); // disk content (the agent's actual write) is the source of truth
    const editor = await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false });

    // If the editor already matches (e.g. user is replaying), skip animation.
    if (target.length === 0) return;

    const frames = planReveal(target, { speed: Math.max(1, this.typingSpeed() || 8) });
    const ctl = { stopped: false, stop() { this.stopped = true; } };
    this.active.set(uri.toString(), ctl);

    // Drive the visible doc through prefixes; LAST frame is target, restoring exact content.
    // We use WorkspaceEdit on the document — the on-disk file is unchanged because we
    // never save here; VS Code will mark the doc dirty but the disk byte equals target.
    // Important: end with applyEdit(target) → doc text === disk text → undo dirty by revert.
    for (let i = 0; i < frames.length; i++) {
      if (ctl.stopped) break;
      const edit = new vscode.WorkspaceEdit();
      const fullRange = new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length));
      edit.replace(uri, fullRange, frames[i]);
      await vscode.workspace.applyEdit(edit);
      if (i < frames.length - 1) await new Promise((r) => setTimeout(r, ANIM_INTERVAL_MS));
    }

    // After the reveal, revert to disk so the doc is no longer "dirty"; on-disk content
    // is the agent's write, so the editor displays exactly that (FR-009).
    try { await vscode.commands.executeCommand("workbench.action.files.revert", uri); } catch { /* ignore */ }

    this.active.delete(uri.toString());
  }
}
