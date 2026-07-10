// Multi-channel human-notification dispatcher (Phase E). Routes an escalation to the team
// over whichever channels are configured: Slack, Telegram, SMS (Twilio), email. Recipients
// come from CONFIG, never from the agent — so an agent (or a prompt-injection) cannot message
// arbitrary destinations. Each channel is "available" only when its credentials exist; an
// unconfigured channel's send() fails closed. `fetchImpl` is injectable for tests.

import { config } from "../config.js";
import { getEmailTransport } from "../email/transport.js";

function notConfigured(channel) {
  const e = new Error(`${channel}_not_configured`);
  e.code = "channel_not_configured";
  return e;
}

function slackChannel(cfg, fetchImpl) {
  const configured = Boolean(cfg.slackWebhookUrl);
  return {
    configured,
    async send({ title, body }) {
      if (!configured) throw notConfigured("slack");
      const res = await fetchImpl(cfg.slackWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `*${title}*\n${body}` }),
      });
      if (!res.ok) throw new Error(`slack_http_${res.status}`);
      return { ok: true };
    },
  };
}

function discordChannel(cfg, fetchImpl) {
  const configured = Boolean(cfg.discordWebhookUrl);
  return {
    configured,
    async send({ title, body }) {
      if (!configured) throw notConfigured("discord");
      const res = await fetchImpl(cfg.discordWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: `**${title}**\n${body}`.slice(0, 1900) }),
      });
      // Discord webhooks return 204 No Content on success.
      if (!res.ok) throw new Error(`discord_http_${res.status}`);
      return { ok: true };
    },
  };
}

function telegramChannel(cfg, fetchImpl) {
  const configured = Boolean(cfg.telegramBotToken && cfg.telegramChatId);
  return {
    configured,
    async send({ title, body }) {
      if (!configured) throw notConfigured("telegram");
      const url = `https://api.telegram.org/bot${cfg.telegramBotToken}/sendMessage`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: cfg.telegramChatId, text: `${title}\n${body}` }),
      });
      if (!res.ok) throw new Error(`telegram_http_${res.status}`);
      return { ok: true };
    },
  };
}

function smsChannel(cfg, fetchImpl) {
  const configured = Boolean(cfg.twilioAccountSid && cfg.twilioAuthToken && cfg.twilioFrom && cfg.teamPhone);
  return {
    configured,
    async send({ title, body }) {
      if (!configured) throw notConfigured("sms");
      const url = `https://api.twilio.com/2010-04-01/Accounts/${cfg.twilioAccountSid}/Messages.json`;
      const auth = Buffer.from(`${cfg.twilioAccountSid}:${cfg.twilioAuthToken}`).toString("base64");
      const form = new URLSearchParams({ From: cfg.twilioFrom, To: cfg.teamPhone, Body: `${title}: ${body}`.slice(0, 1500) });
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
      if (!res.ok) throw new Error(`sms_http_${res.status}`);
      return { ok: true };
    },
  };
}

function emailChannel(cfg) {
  const configured = Boolean(cfg.emailProvider && cfg.teamEmail);
  return {
    configured,
    async send({ title, body }) {
      if (!configured) throw notConfigured("email");
      await getEmailTransport().send({ to: cfg.teamEmail, from: cfg.emailFrom, subject: title, body });
      return { ok: true };
    },
  };
}

/** Build a notifier from config. `impls`/`fetchImpl` are injectable for tests. */
export function createNotifier(cfg = config, { fetchImpl = globalThis.fetch } = {}) {
  const channels = {
    slack: slackChannel(cfg, fetchImpl),
    discord: discordChannel(cfg, fetchImpl),
    telegram: telegramChannel(cfg, fetchImpl),
    sms: smsChannel(cfg, fetchImpl),
    email: emailChannel(cfg),
  };
  return {
    /** Channel names that are configured and ready to deliver (restricted by cfg.notifyChannels). */
    available() {
      const ready = Object.keys(channels).filter((c) => channels[c].configured);
      const allow = cfg.notifyChannels;
      return Array.isArray(allow) && allow.length ? ready.filter((c) => allow.includes(c)) : ready;
    },
    /** Send via one channel. Throws if the channel is unknown or unconfigured. */
    async send(channel, payload) {
      const ch = channels[channel];
      if (!ch) throw notConfigured(channel);
      return ch.send(payload);
    },
  };
}

let _default = null;
export function getNotifier() {
  if (!_default) _default = createNotifier(config);
  return _default;
}
/** Test helper: inject a notifier. */
export function setNotifier(n) {
  _default = n;
}
/** Test helper: clear the singleton. */
export function _resetNotifier() {
  _default = null;
}
