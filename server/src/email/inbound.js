// Inbound email ingestion (Phase C — two-way reply threads). Records a reply from a client
// into the CRM conversation so threads become two-way. An email provider's inbound webhook
// (or an IMAP poller) posts the parsed message; this attaches it to the right conversation.
//
// SECURITY: inbound content is UNTRUSTED. This path only RECORDS the reply and ALERTS our own
// team (notify_human → the team's fixed channels, never the sender). It never replies to,
// emails, or otherwise acts toward the untrusted sender (prompt-injection / TCPA defense).

import { getDataStore } from "../data/store.js";
import { getNotifier } from "../notify/notifier.js";
import { notifyHuman } from "../tools/notifyHuman.js";

const norm = (a) => String(a || "").trim().toLowerCase();

/**
 * Record an inbound email reply against the matching CRM conversation.
 * Resolution order: explicit conversationId → a lead whose contact matches the sender →
 * otherwise a new "inbound" lead + conversation (so nothing is lost).
 * @param {{ from, to?, subject?, body?, messageId?, conversationId? }} msg
 * @param {{ store?, notifier?, notify? }} [opts] `notify:false` skips the team alert.
 */
export async function recordInboundEmail(msg, opts = {}) {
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

  // The lead replied — advance its status. (No action is taken toward the sender.)
  if (convo.leadId && store.leads.get(convo.leadId)) {
    store.leads.update(convo.leadId, { status: "responded" });
  }

  // Alert our own team that a reply came in (fixed channels only, e.g. Discord). Best-effort:
  // a notify failure must never fail ingestion.
  if (opts.notify !== false) {
    const leadName = (convo.leadId && store.leads.get(convo.leadId)?.name) || from;
    try {
      await notifyHuman(
        {
          kind: "human_decision",
          summary: `Lead replied: ${leadName}`,
          details: `${msg.subject ? `Re: ${msg.subject}\n` : ""}${String(msg.body || "").slice(0, 300)}`,
          relatedType: "conversation",
          relatedId: convo.id,
        },
        { store, notifier: opts.notifier || getNotifier() },
      );
    } catch {
      /* alerting is best-effort */
    }
  }

  return { ok: true, output: { conversationId: convo.id, leadId: convo.leadId ?? null, messages: updated.messages.length } };
}

// Normalize a Message-ID / In-Reply-To / References value into bare lowercased ids.
function parseMsgIds(v) {
  if (!v) return [];
  const arr = Array.isArray(v) ? v : String(v).split(/\s+/);
  return arr.map((s) => s.replace(/[<>]/g, "").trim().toLowerCase()).filter(Boolean);
}
const bareId = (id) => String(id || "").replace(/[<>]/g, "").trim().toLowerCase();

/**
 * Decide whether an inbound email is a reply to one of OUR outreach threads, and to which.
 * Relevant iff it references a Message-ID we sent, OR the sender is an address we emailed.
 * Returns the conversationId, or null when the mail isn't tied to anyone we've contacted (so
 * a poller can skip newsletters / unrelated mail — we only ingest lead replies).
 * @param {{ from, inReplyTo?, references? }} msg
 */
export function resolveLeadReply(msg, store) {
  const from = norm(msg.from);
  if (!from) return null;
  const refs = new Set([...parseMsgIds(msg.inReplyTo), ...parseMsgIds(msg.references)]);
  for (const convo of store.conversations.list((c) => c.channel === "email")) {
    for (const m of convo.messages || []) {
      if (m.direction !== "outbound" || !m.sent) continue;
      if (m.messageId && refs.has(bareId(m.messageId))) return convo.id; // threaded reply
      if (m.to && norm(m.to) === from) return convo.id; // reply from someone we emailed
    }
  }
  return null;
}

/**
 * Ingest a batch of parsed inbound emails, recording ONLY replies from leads we've emailed
 * (via resolveLeadReply) and skipping everything else.
 * @param {Array} messages parsed emails ({ from, to?, subject?, body?, messageId?, inReplyTo?, references? })
 * @param {{ store?, notifier?, notify? }} [opts]
 */
export async function ingestInbound(messages, opts = {}) {
  const store = opts.store || getDataStore();
  let processed = 0;
  let skipped = 0;
  for (const msg of messages || []) {
    const conversationId = msg.from ? resolveLeadReply(msg, store) : null;
    if (!conversationId) {
      skipped += 1;
      continue;
    }
    await recordInboundEmail({ ...msg, conversationId }, opts);
    processed += 1;
  }
  return { processed, skipped };
}
