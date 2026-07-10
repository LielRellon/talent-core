// Phase C: inbound email ingestion — two-way reply threads. Records a client reply into the
// matching CRM conversation and alerts our own team (record-only toward the untrusted sender).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDataStore } from "../src/data/store.js";
import { recordInboundEmail, resolveLeadReply, ingestInbound } from "../src/email/inbound.js";

const tmp = () => createDataStore(fs.mkdtempSync(path.join(os.tmpdir(), "in-")));
// No real delivery; notify_human still records a durable notification.
const fakeNotifier = { available: () => [], send: async () => {} };
const opts = (store) => ({ store, notifier: fakeNotifier });

test("threads a reply onto the lead whose contact matches the sender; marks responded + alerts", async () => {
  const store = tmp();
  const lead = store.leads.create({ source: "x", name: "Acme", contact: "buyer@acme.com", status: "contacted" });
  const convo = store.conversations.create({ leadId: lead.id, channel: "email", status: "open", messages: [] });
  store.conversations.addMessage(convo.id, { direction: "outbound", body: "Hi" });

  const r = await recordInboundEmail({ from: "Buyer@Acme.com", subject: "Re: Hi", body: "Sounds good." }, opts(store));
  assert.ok(r.ok);
  assert.equal(r.output.conversationId, convo.id, "appended to the lead's existing thread");
  const after = store.conversations.get(convo.id);
  assert.equal(after.messages.length, 2);
  assert.equal(after.messages[1].direction, "inbound");
  assert.equal(after.messages[1].from, "buyer@acme.com");
  assert.equal(store.leads.get(lead.id).status, "responded");
  // A team alert was recorded for the reply.
  assert.ok(store.notifications.list().some((n) => n.relatedId === convo.id), "reply alert recorded");
});

test("an explicit conversationId is honored", async () => {
  const store = tmp();
  const convo = store.conversations.create({ leadId: null, channel: "email", status: "open", messages: [] });
  const r = await recordInboundEmail({ from: "x@y.com", body: "hi", conversationId: convo.id }, opts(store));
  assert.equal(r.output.conversationId, convo.id);
  assert.equal(store.conversations.get(convo.id).messages[0].direction, "inbound");
});

test("an unknown sender opens a new inbound lead + conversation (nothing lost)", async () => {
  const store = tmp();
  const r = await recordInboundEmail({ from: "stranger@new.com", subject: "Question", body: "Are you available?" }, opts(store));
  assert.ok(r.ok);
  const lead = store.leads.get(r.output.leadId);
  assert.equal(lead.source, "inbound");
  assert.equal(lead.contact, "stranger@new.com");
  assert.equal(lead.status, "responded");
  assert.equal(store.conversations.get(r.output.conversationId).messages[0].body, "Are you available?");
});

test("a message with no sender is rejected (and not alerted)", async () => {
  const store = tmp();
  const r = await recordInboundEmail({ body: "x" }, opts(store));
  assert.equal(r.error, "missing_from");
  assert.equal(store.notifications.list().length, 0);
});

// --- Poller relevance: only ingest replies to threads WE started ---

function threadedStore() {
  const store = tmp();
  const lead = store.leads.create({ source: "x", name: "Corp", status: "contacted" });
  const convo = store.conversations.create({ leadId: lead.id, channel: "email", status: "open", messages: [] });
  store.conversations.addMessage(convo.id, {
    direction: "outbound", sent: true, to: "prospect@corp.com", messageId: "<abc123@gmail.com>", body: "hi",
  });
  return { store, convoId: convo.id };
}

test("resolveLeadReply matches by the recipient we emailed (case-insensitive)", () => {
  const { store, convoId } = threadedStore();
  assert.equal(resolveLeadReply({ from: "Prospect@Corp.com" }, store), convoId);
});

test("resolveLeadReply matches by In-Reply-To message id", () => {
  const { store, convoId } = threadedStore();
  assert.equal(resolveLeadReply({ from: "cfo@corp.com", inReplyTo: "<abc123@gmail.com>" }, store), convoId);
});

test("resolveLeadReply returns null for mail unrelated to our threads", () => {
  const { store } = threadedStore();
  assert.equal(resolveLeadReply({ from: "newsletter@random.com", subject: "Sale!" }, store), null);
});

test("ingestInbound records only lead replies and skips the rest", async () => {
  const { store, convoId } = threadedStore();
  const res = await ingestInbound(
    [
      { from: "prospect@corp.com", subject: "Re: hi", body: "interested" }, // ours → ingest
      { from: "promo@spam.com", subject: "Buy now", body: "..." }, // unrelated → skip
    ],
    { store, notifier: fakeNotifier },
  );
  assert.equal(res.processed, 1);
  assert.equal(res.skipped, 1);
  assert.ok(store.conversations.get(convoId).messages.some((m) => m.direction === "inbound" && m.body === "interested"));
});
