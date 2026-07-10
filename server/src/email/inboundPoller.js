// Gmail (IMAP) inbound poller. Periodically checks the mailbox for NEW mail and feeds only
// lead replies into the CRM (ingestInbound → resolveLeadReply filters out anything not tied to
// a thread we started). Uses a last-seen-UID high-water mark so it never ingests the existing
// backlog: the first poll just records a baseline; later polls process only UIDs above it.
//
// Reuses the Gmail SMTP app password for IMAP. Opt-in via IMAP_ENABLED=true.

import fs from "node:fs";
import path from "node:path";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { config } from "../config.js";
import { getDataStore } from "../data/store.js";
import { getNotifier } from "../notify/notifier.js";
import { ingestInbound } from "./inbound.js";

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(config.imapStatePath, "utf8"));
  } catch {
    return {};
  }
}
function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(config.imapStatePath), { recursive: true });
    fs.writeFileSync(config.imapStatePath, JSON.stringify(state, null, 2));
  } catch {
    /* best-effort */
  }
}

// Flatten a parsed mailparser message into the shape ingestInbound expects.
function toMsg(mail) {
  return {
    from: mail.from?.value?.[0]?.address || "",
    to: mail.to?.text || null,
    subject: mail.subject || null,
    body: mail.text || "",
    messageId: mail.messageId || null,
    inReplyTo: mail.inReplyTo || null,
    references: mail.references || null,
  };
}

/**
 * Poll the mailbox once. First call establishes a baseline (processes nothing); subsequent
 * calls ingest only messages with a UID greater than the last seen.
 * @param {{ store?, notifier?, imap?, ImapFlowImpl?, parseImpl? }} [opts] deps injectable for tests
 */
export async function pollGmail(opts = {}) {
  const cfg = opts.imap || config.imap;
  if (!cfg.user || !cfg.pass) return { ok: false, error: "imap_not_configured" };
  const store = opts.store || getDataStore();
  const notifier = opts.notifier || getNotifier();
  const Client = opts.ImapFlowImpl || ImapFlow;
  const parse = opts.parseImpl || simpleParser;

  const client = new Client({
    host: cfg.host,
    port: cfg.port,
    secure: true,
    auth: { user: cfg.user, pass: cfg.pass },
    logger: false,
  });

  await client.connect();
  const lock = await client.getMailboxLock(cfg.mailbox);
  try {
    const state = loadState();

    // First run for this mailbox → baseline at the current UID frontier; ingest nothing.
    if (state.lastUid == null) {
      const status = await client.status(cfg.mailbox, { uidNext: true });
      saveState({ lastUid: (status.uidNext || 1) - 1 });
      return { ok: true, baseline: true, processed: 0, skipped: 0 };
    }

    const messages = [];
    let maxUid = state.lastUid;
    for await (const item of client.fetch({ uid: `${state.lastUid + 1}:*` }, { uid: true, source: true })) {
      if (item.uid <= state.lastUid) continue; // "N:*" can return the last one; guard it
      maxUid = Math.max(maxUid, item.uid);
      messages.push(toMsg(await parse(item.source)));
    }

    const res = await ingestInbound(messages, { store, notifier });
    saveState({ lastUid: maxUid });
    return { ok: true, ...res };
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}

/**
 * Start polling on an interval. Returns a stop() handle. No-op (disabled) unless configured.
 */
export function startInboundPolling(opts = {}) {
  const cfg = opts.imap || config.imap;
  if (!cfg.enabled || !cfg.user || !cfg.pass) {
    return { started: false, stop() {} };
  }
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap polls
    running = true;
    try {
      const r = await pollGmail(opts);
      if (r.processed) console.log(`[imap] ingested ${r.processed} lead repl${r.processed === 1 ? "y" : "ies"} (${r.skipped} skipped)`);
    } catch (e) {
      console.warn(`[imap] poll failed: ${e.code || e.message}`);
    } finally {
      running = false;
    }
  };
  tick(); // baseline immediately
  const timer = setInterval(tick, cfg.pollMs);
  timer.unref?.();
  return { started: true, stop: () => clearInterval(timer) };
}
