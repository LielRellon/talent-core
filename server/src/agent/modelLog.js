// Provider/model failure log (ops). Append-only JSONL so we can see how often a model botches
// tool calls, hits rate limits, or a run gives up — and how often a retry/model-switch saved
// it. Logging must never break a run, so all filesystem work is wrapped and swallowed.

import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";

/** Append one failure/recovery record (with a timestamp) to the log. Never throws. */
export function logModelFailure(entry) {
  try {
    fs.mkdirSync(path.dirname(config.modelLogPath), { recursive: true });
    fs.appendFileSync(config.modelLogPath, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n");
  } catch {
    /* logging is best-effort — never let it fail a run */
  }
}

/** Read up to `limit` most-recent records (newest last). Missing/corrupt lines are skipped. */
export function readModelFailures(limit = 200) {
  try {
    const lines = fs.readFileSync(config.modelLogPath, "utf8").trim().split("\n").filter(Boolean);
    return lines
      .slice(-limit)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Aggregate the whole log: counts by kind and model, recoveries, and give-ups. */
export function modelFailureSummary() {
  const rows = readModelFailures(100000);
  const byKind = {};
  const byModel = {};
  let recovered = 0;
  let gaveUp = 0;
  for (const r of rows) {
    if (r.event === "recovered") {
      recovered += 1;
      continue;
    }
    if (r.kind) byKind[r.kind] = (byKind[r.kind] || 0) + 1;
    if (r.model) byModel[r.model] = (byModel[r.model] || 0) + 1;
    if (r.willRetry === false) gaveUp += 1;
  }
  return { total: rows.length, byKind, byModel, recovered, gaveUp };
}
