// Phase F selective pre-authorization: safeAutoApprove auto-approves only proven-safe gated
// actions (web_fetch; send_email to a known recipient) and gates everything else.
// Env is set before importing gates/config (config reads SAFE_EMAIL_RECIPIENTS at load), so
// gates is imported dynamically inside the tests.
process.env.SAFE_EMAIL_RECIPIENTS = "known@safe.com,@trusted.com";

import { test } from "node:test";
import assert from "node:assert/strict";

const net = { decision: "gate", kind: "network" };
const email = { decision: "gate", kind: "send_email" };
const del = { decision: "gate", kind: "delete" };

test("safe mode auto-approves web_fetch (already URL-validated)", async () => {
  const { safeAutoApprove } = await import("../src/safety/gates.js");
  assert.equal(safeAutoApprove(net, { url: "https://remoteok.com/api" }, { safe: true }), true);
});

test("safe mode auto-approves send_email only to known recipients", async () => {
  const { safeAutoApprove } = await import("../src/safety/gates.js");
  assert.equal(safeAutoApprove(email, { to: "Known@Safe.com" }, { safe: true }), true); // exact, case-insensitive
  assert.equal(safeAutoApprove(email, { to: "anyone@trusted.com" }, { safe: true }), true); // @domain suffix
  assert.equal(safeAutoApprove(email, { to: "stranger@other.com" }, { safe: true }), false); // unknown → gate
  assert.equal(safeAutoApprove(email, { to: "" }, { safe: true }), false);
});

test("destructive gated actions are never auto-approved, even in safe mode", async () => {
  const { safeAutoApprove } = await import("../src/safety/gates.js");
  assert.equal(safeAutoApprove(del, {}, { safe: true }), false);
});

test("without safe mode nothing is auto-approved", async () => {
  const { safeAutoApprove } = await import("../src/safety/gates.js");
  assert.equal(safeAutoApprove(net, { url: "x" }, { safe: false }), false);
  assert.equal(safeAutoApprove(email, { to: "known@safe.com" }, {}), false);
});
