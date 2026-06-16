// Outbound email tools (Phase C). `send_email` is GATED (human approval) and enforces the
// project's compliance rules before anything leaves: suppression/consent check, mandatory AI
// disclosure, and a real-transport requirement (fails closed until configured). On success it
// records the sent message into the lead's conversation thread (draft:false) and marks the
// lead contacted. `email_suppress` adds an address to the opt-out ledger (honor "stop").

import { config } from "../config.js";
import { getDataStore } from "../data/store.js";
import { getEmailTransport } from "../email/transport.js";

const store = (ctx) => ctx?.store || getDataStore();
const transport = (ctx) => ctx?.emailTransport || getEmailTransport();

// Pragmatic address shape check (not full RFC 5322 — just enough to reject garbage).
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export async function sendEmail(args, ctx) {
  const s = store(ctx);
  const to = String(args.to || "").trim().toLowerCase();
  if (!EMAIL_RE.test(to)) return { ok: false, error: "invalid_address" };

  // Consent/anti-spam: never email a suppressed (opted-out) address.
  if (s.suppressions.has(to)) {
    return { ok: false, error: "suppressed", detail: "recipient is on the suppression list" };
  }

  // Mandatory AI disclosure — append unless the body already discloses.
  const body = /ai assistant/i.test(args.body) ? args.body : `${args.body}\n\n${config.emailDisclosure}`;
  const from = args.from || config.emailFrom || "";

  let sent;
  try {
    sent = await transport(ctx).send({ to, from, subject: args.subject, body });
  } catch (e) {
    return { ok: false, error: e.code || "send_failed", detail: e.message };
  }

  // Always record the send for the CRM audit trail: thread it to the given conversation/lead
  // when provided, otherwise open a standalone thread so outreach is never lost (the model may
  // send before it has a lead id). The lead is marked contacted only when the thread has one.
  let convo = args.conversationId ? s.conversations.get(args.conversationId) : null;
  if (!convo) {
    // Prefer the explicit lead; otherwise link by matching the recipient to a lead's contact
    // (so an unthreaded send still attaches to a known lead and marks it contacted).
    let leadId = args.leadId && s.leads.get(args.leadId) ? args.leadId : null;
    if (!leadId) {
      const match = s.leads.list((l) => String(l.contact || "").trim().toLowerCase() === to)[0];
      if (match) leadId = match.id;
    }
    convo = s.conversations.create({ leadId, channel: "email", subject: args.subject ?? null, status: "open", messages: [] });
  }
  s.conversations.addMessage(convo.id, {
    direction: "outbound",
    draft: false,
    sent: true,
    sentAt: new Date().toISOString(),
    author: ctx?.personaId || "agent",
    channel: "email",
    to,
    subject: args.subject ?? null,
    body,
    messageId: sent?.id ?? null,
  });
  if (convo.leadId && s.leads.get(convo.leadId)) {
    s.leads.update(convo.leadId, { status: "contacted" });
  }

  return { ok: true, output: { messageId: sent?.id ?? null, to, conversationId: convo.id, status: "sent" } };
}

export async function emailSuppress(args, ctx) {
  const entry = store(ctx).suppressions.add(args.address, args.reason);
  return { ok: true, output: { suppressed: entry.address, reason: entry.reason } };
}

export const OUTREACH_TOOL_NAMES = ["send_email", "email_suppress"];

export const OUTREACH_EXECUTORS = {
  send_email: sendEmail,
  email_suppress: emailSuppress,
};

export const OUTREACH_TOOL_DEFS = {
  send_email: {
    name: "send_email",
    description:
      "Send an email to a lead. GATED — requires human approval; nothing is sent without it. The recipient " +
      "must not be on the suppression list, an AI-assistant disclosure is added automatically, and the send is " +
      "recorded in the conversation thread. Provide leadId or conversationId to thread it.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email address." },
        subject: { type: "string", description: "Email subject." },
        body: { type: "string", description: "Email body (plain text)." },
        leadId: { type: "string", description: "Lead this email is for (creates a conversation thread)." },
        conversationId: { type: "string", description: "Existing conversation to record the send under." },
      },
      required: ["to", "subject", "body"],
      additionalProperties: false,
    },
  },
  email_suppress: {
    name: "email_suppress",
    description: "Add an email address to the suppression/opt-out list so it is never emailed again (honor 'stop'/unsubscribe).",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Email address to suppress." },
        reason: { type: "string", description: "Why (e.g. 'requested opt-out', 'bounced')." },
      },
      required: ["address"],
      additionalProperties: false,
    },
  },
};
