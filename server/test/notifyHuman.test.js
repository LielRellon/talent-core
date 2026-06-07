// Phase E: notify_human through the real dispatch path — durable record + best-effort delivery.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventBus } from "../src/events/bus.js";
import { dispatchTool } from "../src/tools/dispatch.js";
import { makeLimitSet } from "../src/safety/limits.js";
import { createDataStore } from "../src/data/store.js";
import { classify } from "../src/safety/gates.js";
import { resolveToolNames } from "../src/agent/capabilities.js";
import { NOTIFY_TOOL_NAMES } from "../src/tools/notifyHuman.js";

function makeCtx(notifier) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notify-"));
  const bus = new EventBus("n1");
  const events = [];
  bus.subscribe((e) => events.push(e));
  return {
    events,
    ctx: {
      bus,
      workspaceRoot: dir,
      limits: makeLimitSet({}),
      filesTouched: new Set(),
      preauth: {},
      requestApproval: async () => true,
      personaId: "bd",
      store: createDataStore(dir),
      notifier,
    },
  };
}

// A stub notifier: `slack` and `email` available; `slack` works, `email` throws.
const stubNotifier = (sent) => ({
  available: () => ["slack", "email"],
  async send(channel, payload) {
    if (channel === "email") throw new Error("email_boom");
    sent.push({ channel, payload });
    return { ok: true };
  },
});

test("notify_human is NOT gated (internal, config-routed recipients)", () => {
  assert.equal(classify("notify_human", { kind: "meeting_request", summary: "x" }).decision, "allow");
});

test("records a durable notification and delivers to available channels", async () => {
  const sent = [];
  const { ctx } = makeCtx(stubNotifier(sent));
  const r = await dispatchTool(
    "notify_human",
    { kind: "meeting_request", summary: "Client wants a video call", details: "Tue 3pm?", relatedType: "lead", relatedId: "abc" },
    ctx,
  );
  assert.equal(r.ok, true);
  assert.equal(r.output.status, "sent");
  assert.deepEqual(r.output.delivered, ["slack"]);
  assert.deepEqual(r.output.failed, ["email"]); // stub email throws
  // persisted
  const note = ctx.store.notifications.get(r.output.notificationId);
  assert.equal(note.kind, "meeting_request");
  assert.equal(note.status, "sent");
  assert.equal(note.deliveries.length, 2);
  // slack actually received the message
  assert.match(sent[0].payload.title, /meeting request/i);
});

test("requested channels that are unavailable are skipped (not failed)", async () => {
  const sent = [];
  const { ctx } = makeCtx(stubNotifier(sent));
  const r = await dispatchTool("notify_human", { kind: "escalation", summary: "x", channels: ["slack", "sms"] }, ctx);
  assert.deepEqual(r.output.delivered, ["slack"]);
  assert.deepEqual(r.output.skipped, ["sms"]); // sms not in available()
});

test("with NO channels available it still records the escalation (status: recorded)", async () => {
  const noneNotifier = { available: () => [], async send() { throw new Error("should not be called"); } };
  const { ctx } = makeCtx(noneNotifier);
  const r = await dispatchTool("notify_human", { kind: "human_decision", summary: "need a decision" }, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.output.status, "recorded");
  assert.deepEqual(r.output.delivered, []);
  assert.ok(ctx.store.notifications.get(r.output.notificationId));
});

test("an unknown kind is normalized to 'other'; summary is required by schema", async () => {
  const { ctx } = makeCtx(stubNotifier([]));
  const r = await dispatchTool("notify_human", { kind: "banana", summary: "hi" }, ctx);
  assert.equal(ctx.store.notifications.get(r.output.notificationId).kind, "other");

  const missing = await dispatchTool("notify_human", { kind: "escalation" }, ctx); // no summary
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "invalid_args");
});

test("the notify capability maps to notify_human", () => {
  assert.deepEqual(resolveToolNames({ capabilities: ["notify"] }), [...NOTIFY_TOOL_NAMES]);
});
