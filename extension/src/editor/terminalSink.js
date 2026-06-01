// A single VS Code Pseudoterminal named "Talent Core" that prints each run_command's
// command line, its captured output, and its exit code. ANSI-colored exit lines.
// Never executes anything — output comes from the backend (FR-009 / FR-014).
import * as vscode from "vscode";

const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

export class TerminalSink {
  constructor({ autoShow }) {
    this.autoShow = autoShow;
    this.pendingByCallId = new Map();
    this._terminal = null;
    this._emitter = null;
  }

  _ensureTerminal() {
    if (this._terminal) return;
    const emitter = new vscode.EventEmitter();
    const pty = {
      onDidWrite: emitter.event,
      open: () => emitter.fire(`${DIM}Talent Core agent output${RESET}\r\n`),
      close: () => {},
      handleInput: () => {}, // read-only
    };
    this._emitter = emitter;
    this._terminal = vscode.window.createTerminal({ name: "Talent Core", pty });
    if (this.autoShow()) this._terminal.show(true);
  }

  _write(text) {
    this._ensureTerminal();
    // Convert lone LF to CRLF for terminals.
    this._emitter.fire(text.replace(/\r?\n/g, "\r\n"));
  }

  /** Print "$ <command>" when a run_command is dispatched. */
  printCommand(callId, command) {
    this.pendingByCallId.set(callId, command);
    this._write(`\r\n${DIM}$${RESET} ${command}\r\n`);
  }

  /** On a tool_result for run_command: print stdout/stderr + exit code. */
  maybePrintResult(toolResultData) {
    if (!toolResultData) return;
    const { callId, ok, output, error } = toolResultData;
    if (!this.pendingByCallId.has(callId)) return; // not a run_command we tracked
    this.pendingByCallId.delete(callId);
    if (!ok) {
      this._write(`${RED}error:${RESET} ${error || "unknown"}\r\n`);
      return;
    }
    const { exitCode, stdout, stderr } = output || {};
    if (stdout) this._write(stdout);
    if (stderr) this._write(`${RED}${stderr}${RESET}`);
    const color = exitCode === 0 ? GREEN : RED;
    this._write(`${color}[exit ${exitCode}]${RESET}\r\n`);
  }

  reset() {
    this.pendingByCallId.clear();
    // Keep the terminal between runs — running commands still scroll into it.
  }

  dispose() {
    try { this._terminal?.dispose(); } catch { /* ignore */ }
    this._terminal = null;
    this._emitter = null;
  }
}
