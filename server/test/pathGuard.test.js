// T023: path confinement (FR-009, SC-003).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveInWorkspace, OutsideWorkspaceError } from "../src/safety/pathGuard.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-"));
fs.mkdirSync(path.join(root, "sub"), { recursive: true });
fs.writeFileSync(path.join(root, "ok.txt"), "hi");

test("allows in-workspace relative path", () => {
  const abs = resolveInWorkspace(root, "sub/file.js");
  assert.ok(abs.startsWith(fs.realpathSync(root)));
});

test("rejects parent-escape via ..", () => {
  assert.throws(() => resolveInWorkspace(root, "../escape.txt"), OutsideWorkspaceError);
  assert.throws(() => resolveInWorkspace(root, "sub/../../escape.txt"), OutsideWorkspaceError);
});

test("re-anchors absolute path under root (no escape)", () => {
  const abs = resolveInWorkspace(root, "/etc/passwd");
  assert.ok(abs.startsWith(fs.realpathSync(root)));
  assert.ok(abs.endsWith(path.join("etc", "passwd")));
});

test("rejects symlink escape", () => {
  // Symlink to a REAL directory outside the workspace. Using an existing target makes the
  // guard's realpath check behave identically on macOS/Linux and Windows — a non-existent
  // target (e.g. "/etc" → "C:\etc" on Windows) would resolve away and hide the escape.
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
  fs.writeFileSync(path.join(outside, "secret.txt"), "x");
  const link = path.join(root, "link");
  try {
    fs.symlinkSync(outside, link, "dir"); // "dir" type is required for directory symlinks on Windows
  } catch {
    return; // symlink creation not permitted on this platform/config — skip
  }
  assert.throws(() => resolveInWorkspace(root, "link/secret.txt"), OutsideWorkspaceError);
});
