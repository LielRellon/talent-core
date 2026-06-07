// Phase E: the multi-channel notifier — availability detection + per-channel delivery.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNotifier } from "../src/notify/notifier.js";

const BASE = {
  emailProvider: "", teamEmail: "", emailFrom: "",
  slackWebhookUrl: "", discordWebhookUrl: "", telegramBotToken: "", telegramChatId: "",
  twilioAccountSid: "", twilioAuthToken: "", twilioFrom: "", teamPhone: "",
};

test("available() reflects only configured channels", () => {
  const none = createNotifier({ ...BASE });
  assert.deepEqual(none.available(), []);

  const some = createNotifier({ ...BASE, slackWebhookUrl: "https://hooks.slack.test/x", emailProvider: "smtp", teamEmail: "team@co.com" });
  assert.deepEqual(some.available().sort(), ["email", "slack"]);
});

test("an unconfigured channel fails closed", async () => {
  const n = createNotifier({ ...BASE });
  await assert.rejects(() => n.send("slack", { title: "t", body: "b" }), /channel_not_configured|slack_not_configured/);
});

test("an unknown channel is rejected", async () => {
  const n = createNotifier({ ...BASE });
  await assert.rejects(() => n.send("carrier-pigeon", { title: "t", body: "b" }));
});

test("configured Slack posts the message to the webhook", async () => {
  let captured = null;
  const fetchImpl = async (url, opts) => { captured = { url, body: JSON.parse(opts.body) }; return { ok: true, status: 200 }; };
  const n = createNotifier({ ...BASE, slackWebhookUrl: "https://hooks.slack.test/abc" }, { fetchImpl });
  const r = await n.send("slack", { title: "Meeting request", body: "Client wants a call" });
  assert.equal(r.ok, true);
  assert.equal(captured.url, "https://hooks.slack.test/abc");
  assert.match(captured.body.text, /Meeting request/);
});

test("configured Discord posts to the webhook (treats 204 as success)", async () => {
  let captured = null;
  const fetchImpl = async (url, opts) => { captured = { url, body: JSON.parse(opts.body) }; return { ok: true, status: 204 }; };
  const n = createNotifier({ ...BASE, discordWebhookUrl: "https://discord.test/api/webhooks/1/abc" }, { fetchImpl });
  const r = await n.send("discord", { title: "Meeting request", body: "Client wants a call" });
  assert.equal(r.ok, true);
  assert.equal(captured.url, "https://discord.test/api/webhooks/1/abc");
  assert.match(captured.body.content, /Meeting request/);
});

test("configured Telegram calls the bot API; HTTP error throws", async () => {
  const okFetch = async (url) => ({ ok: true, status: 200, _url: url });
  const n = createNotifier({ ...BASE, telegramBotToken: "T", telegramChatId: "42" }, { fetchImpl: okFetch });
  assert.equal((await n.send("telegram", { title: "t", body: "b" })).ok, true);

  const badFetch = async () => ({ ok: false, status: 500 });
  const n2 = createNotifier({ ...BASE, telegramBotToken: "T", telegramChatId: "42" }, { fetchImpl: badFetch });
  await assert.rejects(() => n2.send("telegram", { title: "t", body: "b" }), /telegram_http_500/);
});
