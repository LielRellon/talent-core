// T007: start-command detection from package.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectStartCommand } from "../src/preview/detect.js";

function tmpWith(pkg) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pdet-"));
  if (pkg) fs.writeFileSync(path.join(d, "package.json"), JSON.stringify(pkg));
  return d;
}

test("prefers dev over start", () => {
  const d = tmpWith({ scripts: { dev: "vite", start: "node ." } });
  assert.deepEqual(detectStartCommand(d), { command: "npm run dev", source: "dev" });
});

test("falls back to start", () => {
  const d = tmpWith({ scripts: { start: "node server.js" } });
  assert.deepEqual(detectStartCommand(d), { command: "npm start", source: "start" });
});

test("returns null when no scripts / no package.json", () => {
  assert.equal(detectStartCommand(tmpWith({ name: "x" })), null);
  assert.equal(detectStartCommand(tmpWith(null)), null);
});
