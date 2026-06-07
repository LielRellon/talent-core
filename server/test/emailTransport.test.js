// Phase C/E: email transport modes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEmailTransport } from "../src/email/transport.js";

test("no provider configured → fails closed", async () => {
  const t = createEmailTransport({ emailProvider: "" });
  assert.equal(t.configured, false);
  await assert.rejects(() => t.send({ to: "a@b.com", subject: "s", body: "b" }), /email_transport_not_configured/);
});

test("console provider → dry-run success (no real delivery)", async () => {
  const t = createEmailTransport({ emailProvider: "console" });
  assert.equal(t.configured, true);
  const r = await t.send({ to: "a@b.com", subject: "Hi", body: "body" });
  assert.ok(r.id.startsWith("console_"));
  assert.equal(r.dryRun, true);
  assert.equal(r.delivered, false);
});
