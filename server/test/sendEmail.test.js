// Phase C: outbound email through the real dispatch/gate path (gated send + compliance).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventBus } from "../src/events/bus.js";
import { dispatchTool } from "../src/tools/dispatch.js";
import { makeLimitSet } from "../src/safety/limits.js";
import { createDataStore } from "../src/data/store.js";
import { classify, isPreAuthorized } from "../src/safety/gates.js";

function makeCtx({ approve = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-"));
  const bus = new EventBus("m1");
  const events = [];
  bus.subscribe((e) => events.push(e));
  const sends = [];
  // Recording stub transport (stands in for SMTP/Postmark/etc.).
  const emailTransport = {
    configured: true,
    async send(payload) {
      sends.push(payload);
      return { id: "msg_" + sends.length };
    },
  };
  return {
    events,
    sends,
    ctx: {
      bus,
      workspaceRoot: dir,
      limits: makeLimitSet({}),
      filesTouched: new Set(),
      preauth: {},
      requestApproval: async () => approve,
      personaId: "bd",
      store: createDataStore(dir),
      emailTransport,
    },
  };
}

test("send_email is classified as a gated action", () => {
  const cls = classify("send_email", { to: "x@y.com" });
  assert.equal(cls.decision, "gate");
  assert.equal(cls.kind, "send_email");
  assert.equal(isPreAuthorized(cls, { kinds: ["send_email"] }), true);
});

test("approved send delivers, appends a sent (non-draft) message, marks lead contacted", async () => {
  const { ctx, sends } = makeCtx({ approve: true });
  const lead = ctx.store.leads.create({ source: "x", name: "Acme", status: "new" });
  const r = await dispatchTool(
    "send_email",
    { to: "Buyer@Acme.com", subject: "Hello", body: "We can help. I am an AI assistant for Talent Core.", leadId: lead.id },
    ctx,
  );
  assert.equal(r.ok, true);
  assert.equal(r.output.status, "sent");
  assert.equal(sends.length, 1);
  assert.equal(sends[0].to, "buyer@acme.com"); // normalized
  const convo = ctx.store.conversations.get(r.output.conversationId);
  assert.equal(convo.messages[0].draft, false);
  assert.equal(convo.messages[0].sent, true);
  assert.equal(ctx.store.leads.get(lead.id).status, "contacted");
});

test("denying approval blocks the send entirely", async () => {
  const { ctx, sends } = makeCtx({ approve: false });
  const r = await dispatchTool("send_email", { to: "a@b.com", subject: "s", body: "b" }, ctx);
  assert.equal(r.error, "approval_denied");
  assert.equal(sends.length, 0);
});

test("a suppressed recipient is never emailed (even after approval)", async () => {
  const { ctx, sends } = makeCtx({ approve: true });
  ctx.store.suppressions.add("stop@nope.com", "requested opt-out");
  const r = await dispatchTool("send_email", { to: "STOP@nope.com", subject: "s", body: "b" }, ctx);
  assert.equal(r.ok, false);
  assert.equal(r.error, "suppressed");
  assert.equal(sends.length, 0);
});

test("invalid address is rejected before any send", async () => {
  const { ctx, sends } = makeCtx({ approve: true });
  const r = await dispatchTool("send_email", { to: "not-an-email", subject: "s", body: "b" }, ctx);
  assert.equal(r.error, "invalid_address");
  assert.equal(sends.length, 0);
});

test("AI disclosure is appended when missing and preserved when present", async () => {
  const { ctx, sends } = makeCtx({ approve: true });
  await dispatchTool("send_email", { to: "a@b.com", subject: "s", body: "No disclosure here." }, ctx);
  assert.match(sends[0].body, /AI assistant/i, "disclosure auto-appended");

  await dispatchTool("send_email", { to: "c@d.com", subject: "s", body: "Hi — I am an AI assistant for Talent Core." }, ctx);
  // Not double-disclosed: only the one the author wrote.
  assert.equal((sends[1].body.match(/AI assistant/gi) || []).length, 1);
});

test("email_suppress adds an address; a later send to it is blocked", async () => {
  const { ctx, sends } = makeCtx({ approve: true });
  const sup = await dispatchTool("email_suppress", { address: "Gone@x.com", reason: "opt-out" }, ctx);
  assert.equal(sup.ok, true);
  assert.equal(sup.output.suppressed, "gone@x.com");
  const r = await dispatchTool("send_email", { to: "gone@x.com", subject: "s", body: "b" }, ctx);
  assert.equal(r.error, "suppressed");
  assert.equal(sends.length, 0);
});

test("a send with no leadId still records a standalone conversation (audit trail)", async () => {
  const { ctx, sends } = makeCtx({ approve: true });
  const r = await dispatchTool(
    "send_email",
    { to: "founder@example.com", subject: "Hi", body: "We can help. I am an AI assistant for Talent Core." },
    ctx,
  );
  assert.equal(r.ok, true);
  assert.equal(sends.length, 1);
  const convo = ctx.store.conversations.get(r.output.conversationId);
  assert.ok(convo, "a conversation was opened for the unthreaded send");
  assert.equal(convo.leadId, null);
  assert.equal(convo.messages[0].sent, true);
  assert.equal(convo.messages[0].to, "founder@example.com");
});

test("an unthreaded send links to a lead whose contact matches the recipient", async () => {
  const { ctx } = makeCtx({ approve: true });
  const lead = ctx.store.leads.create({ source: "x", name: "Acme", contact: "founder@acme.com", status: "new" });
  const r = await dispatchTool(
    "send_email",
    { to: "Founder@Acme.com", subject: "Hi", body: "Hello — I am an AI assistant for Talent Core." }, // no leadId
    ctx,
  );
  assert.equal(r.ok, true);
  const convo = ctx.store.conversations.get(r.output.conversationId);
  assert.equal(convo.leadId, lead.id, "linked to the matching lead by recipient");
  assert.equal(ctx.store.leads.get(lead.id).status, "contacted");
});

test("default transport fails closed (no provider configured) — nothing leaks out", async () => {
  // No emailTransport injected → falls back to the real default (unconfigured).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mail2-"));
  const bus = new EventBus("m2");
  const ctx = {
    bus,
    workspaceRoot: dir,
    limits: makeLimitSet({}),
    filesTouched: new Set(),
    preauth: { autoApprove: true },
    requestApproval: async () => true,
    personaId: "bd",
    store: createDataStore(dir),
  };
  const r = await dispatchTool("send_email", { to: "a@b.com", subject: "s", body: "b" }, ctx);
  assert.equal(r.ok, false);
  assert.equal(r.error, "email_transport_not_configured");
});
