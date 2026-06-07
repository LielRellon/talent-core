// notify_human tool (Phase E). Escalates to real humans when a client wants a live meeting
// or any human decision is needed. It ALWAYS records a durable Notification (the backstop, so
// nothing is lost even if no channel is live), then best-effort delivers over the configured
// channels and reports what was delivered / failed / skipped. Not gated: it reaches only
// pre-configured team destinations (recipients are never agent-supplied), and is audited.

import { getDataStore } from "../data/store.js";
import { getNotifier } from "../notify/notifier.js";

const VALID_KINDS = ["meeting_request", "approval_needed", "human_decision", "escalation", "other"];

export async function notifyHuman(args, ctx) {
  const s = ctx?.store || getDataStore();
  const notifier = ctx?.notifier || getNotifier();

  const kind = VALID_KINDS.includes(args.kind) ? args.kind : "other";
  const available = notifier.available();
  const requested = Array.isArray(args.channels) && args.channels.length ? args.channels : available;
  const targets = requested.filter((c) => available.includes(c));
  const skipped = requested.filter((c) => !available.includes(c));

  // Durable backstop: persist the escalation regardless of channel delivery.
  const note = s.notifications.create({
    kind,
    summary: args.summary,
    details: args.details ?? null,
    relatedType: args.relatedType ?? null,
    relatedId: args.relatedId ?? null,
    channelsRequested: requested,
    status: "pending",
    deliveries: [],
  });

  const title = `[TalentCore] ${kind.replace(/_/g, " ")}: ${args.summary}`;
  const body = [args.details, args.relatedType ? `Related: ${args.relatedType} ${args.relatedId || ""}`.trim() : null]
    .filter(Boolean)
    .join("\n");

  const deliveries = [];
  for (const ch of targets) {
    try {
      await notifier.send(ch, { title, body });
      deliveries.push({ channel: ch, ok: true });
    } catch (e) {
      deliveries.push({ channel: ch, ok: false, error: e.code || e.message });
    }
  }

  const delivered = deliveries.filter((d) => d.ok).map((d) => d.channel);
  const failed = deliveries.filter((d) => !d.ok).map((d) => d.channel);
  const status = delivered.length ? "sent" : "recorded";
  s.notifications.update(note.id, { deliveries, status });

  return { ok: true, output: { notificationId: note.id, status, delivered, failed, skipped } };
}

export const NOTIFY_TOOL_NAMES = ["notify_human"];

export const NOTIFY_EXECUTORS = {
  notify_human: notifyHuman,
};

export const NOTIFY_TOOL_DEFS = {
  notify_human: {
    name: "notify_human",
    description:
      "Alert the human team when a client wants a live audio/video meeting or any human decision is needed. " +
      "Always records the escalation and delivers to the team's configured channels (Slack/Telegram/SMS/email). " +
      "Recipients are fixed by the team — you only provide the message and which channels to try.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          description: "meeting_request | approval_needed | human_decision | escalation | other",
        },
        summary: { type: "string", description: "One-line summary of why a human is needed." },
        details: { type: "string", description: "Context: what the client asked, proposed times, etc." },
        channels: {
          type: "array",
          items: { type: "string" },
          description: "Optional subset of channels to try (slack/telegram/sms/email). Omit to use all available.",
        },
        relatedType: { type: "string", description: "Optional linked entity type (e.g. lead, conversation)." },
        relatedId: { type: "string", description: "Optional linked entity id." },
      },
      required: ["kind", "summary"],
      additionalProperties: false,
    },
  },
};
