// Inbound email ingestion (Phase C — two-way reply threads). Records a reply from a client
// into the CRM conversation so threads become two-way. An email provider's inbound webhook
// (or an IMAP poller) posts the parsed message; this attaches it to the right conversation.
//
// SECURITY: inbound content is UNTRUSTED. This function ONLY records — it never sends, never
// notifies, and never triggers any outbound action (prompt-injection / TCPA defense). A human
// or an agent decides what to do with the reply afterward.

import { getDataStore } from "../data/store.js";

const norm = (a) => String(a || "").trim().toLowerCase();

/**
 * Record an inbound email reply against the matching CRM conversation.
 * Resolution order: explicit conversationId → a lead whose contact matches the sender →
 * otherwise a new "inbound" lead + conversation (so nothing is lost).
 * @param {{ from, to?, subject?, body?, messageId?, conversationId? }} msg
 * @param {{ store? }} [opts]
 */
export function recordInboundEmail(msg, opts = {}) {
  const store = opts.store || getDataStore();
  const from = norm(msg.from);
  if (!from) return { ok: false, error: "missing_from" };

  // 1. Explicit thread.
  let convo = msg.conversationId ? store.conversations.get(msg.conversationId) : null;

  // 2. Match a lead by contact, then its email thread.
  let lead = null;
  if (!convo) {
    lead = store.leads.list((l) => norm(l.contact) === from)[0] || null;
    if (lead) convo = store.conversations.list((c) => c.leadId === lead.id && c.channel === "email")[0] || null;
  }

  // 3. Unknown sender → open a new inbound lead + conversation so the reply is never lost.
  if (!convo) {
    if (!lead) lead = store.leads.create({ source: "inbound", name: from, contact: from, status: "responded" });
    convo = store.conversations.create({ leadId: lead.id, channel: "email", subject: msg.subject ?? null, status: "open", messages: [] });
  }

  const updated = store.conversations.addMessage(convo.id, {
    direction: "inbound",
    draft: false,
    sent: false,
    from,
    to: msg.to ?? null,
    subject: msg.subject ?? null,
    body: msg.body ?? "",
    messageId: msg.messageId ?? null,
    receivedAt: new Date().toISOString(),
  });

  // The lead replied — advance its status. (Recording only; no outbound is triggered.)
  if (convo.leadId && store.leads.get(convo.leadId)) {
    store.leads.update(convo.leadId, { status: "responded" });
  }

  return { ok: true, output: { conversationId: convo.id, leadId: convo.leadId ?? null, messages: updated.messages.length } };
}
