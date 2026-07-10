// Provider/model failure log: append, read, and summarize. Uses a temp log path set before
// importing (config reads MODEL_LOG_PATH at load).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.MODEL_LOG_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mlog-")), "model-failures.jsonl");

import { test } from "node:test";
import assert from "node:assert/strict";

test("logs failures/recoveries and summarizes them", async () => {
  const { logModelFailure, readModelFailures, modelFailureSummary } = await import("../src/agent/modelLog.js");

  logModelFailure({ event: "error", kind: "tool_use_failed", model: "70b", attempt: 1, willRetry: true });
  logModelFailure({ event: "error", kind: "tool_use_failed", model: "8b", attempt: 2, willRetry: false });
  logModelFailure({ event: "error", kind: "rate_limit", model: "70b", attempt: 1, willRetry: true });
  logModelFailure({ event: "recovered", model: "8b", attempts: 3 });

  const rows = readModelFailures();
  assert.equal(rows.length, 4);
  assert.ok(rows[0].ts, "timestamp stamped");

  const s = modelFailureSummary();
  assert.equal(s.byKind.tool_use_failed, 2);
  assert.equal(s.byKind.rate_limit, 1);
  assert.equal(s.byModel["70b"], 2);
  assert.equal(s.recovered, 1);
  assert.equal(s.gaveUp, 1); // the one willRetry:false
});
