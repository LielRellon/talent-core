// Phase C: inbound email ingestion — two-way reply threads. Records a client reply into the
// matching CRM conversation; pure recording (never triggers outbound).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDataStore } from "../src/data/store.js";
import { recordInboundEmail } from "../src/email/inbound.js";

const tmp = () => createDataStore(fs.mkdtempSync(path.join(os.tmpdir(), "in-")));

test("threads a reply onto the lead whose contact matches the sender; marks them responded", () => {
  const store = tmp();
  const lead = store.leads.create({ source: "x", name: "Acme", contact: "buyer@acme.com", status: "contacted" });
  const convo = store.conversations.create({ leadId: lead.id, channel: "email", status: "open", messages: [] });
  store.conversations.addMessage(convo.id, { direction: "outbound", body: "Hi" });

  const r = recordInboundEmail({ from: "Buyer@Acme.com", subject: "Re: Hi", body: "Sounds good." }, { store });
  assert.ok(r.ok);
  assert.equal(r.output.conversationId, convo.id, "appended to the lead's existing thread");
  const after = store.conversations.get(convo.id);
  assert.equal(after.messages.length, 2);
  assert.equal(after.messages[1].direction, "inbound");
  assert.equal(after.messages[1].from, "buyer@acme.com");
  assert.equal(store.leads.get(lead.id).status, "responded");
});

test("an explicit conversationId is honored", () => {
  const store = tmp();
  const convo = store.conversations.create({ leadId: null, channel: "email", status: "open", messages: [] });
  const r = recordInboundEmail({ from: "x@y.com", body: "hi", conversationId: convo.id }, { store });
  assert.equal(r.output.conversationId, convo.id);
  assert.equal(store.conversations.get(convo.id).messages[0].direction, "inbound");
});

test("an unknown sender opens a new inbound lead + conversation (nothing lost)", () => {
  const store = tmp();
  const r = recordInboundEmail({ from: "stranger@new.com", subject: "Question", body: "Are you available?" }, { store });
  assert.ok(r.ok);
  const lead = store.leads.get(r.output.leadId);
  assert.equal(lead.source, "inbound");
  assert.equal(lead.contact, "stranger@new.com");
  assert.equal(lead.status, "responded");
  assert.equal(store.conversations.get(r.output.conversationId).messages[0].body, "Are you available?");
});

test("a message with no sender is rejected", () => {
  assert.equal(recordInboundEmail({ body: "x" }, { store: tmp() }).error, "missing_from");
});
