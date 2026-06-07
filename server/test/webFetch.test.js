// Phase B: web_fetch driven through the real dispatch choke point (gate + executor).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventBus } from "../src/events/bus.js";
import { dispatchTool } from "../src/tools/dispatch.js";
import { makeLimitSet } from "../src/safety/limits.js";
import { config } from "../src/config.js";
import { resolveToolNames } from "../src/agent/capabilities.js";

// A domain on the default allow-list (see config.discoveryAllowlist) and one that is not.
const ALLOWED = "https://remoteok.com/api";
const OFF_LIST = "https://evil.example.com/x";

function makeCtx({ approve = true, fetchImpl } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-"));
  const bus = new EventBus("wf1");
  const events = [];
  bus.subscribe((e) => events.push(e));
  let fetchCalls = 0;
  const defaultStub = async (url) => {
    fetchCalls++;
    return {
      url,
      status: 200,
      headers: { get: () => "application/json" },
      text: async () => '[{"position":"Senior Dev","company":"Acme"}]',
    };
  };
  return {
    events,
    calls: () => fetchCalls,
    ctx: {
      bus,
      workspaceRoot: root,
      limits: makeLimitSet({}),
      filesTouched: new Set(),
      preauth: {},
      requestApproval: async () => approve,
      personaId: "bd",
      fetchImpl: fetchImpl || defaultStub,
    },
  };
}

test("an allow-listed URL is gated, approved, then fetched", async () => {
  const { ctx, events } = makeCtx({ approve: true });
  const r = await dispatchTool("web_fetch", { url: ALLOWED }, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.output.status, 200);
  assert.match(r.output.body, /Senior Dev/);
  assert.ok(events.find((e) => e.type === "approval_request"));
  assert.ok(events.find((e) => e.type === "approval_decision" && e.data.approved === true));
});

test("an off-allow-list URL is refused outright — no approval, no fetch", async () => {
  const { ctx, events, calls } = makeCtx({ approve: true });
  const r = await dispatchTool("web_fetch", { url: OFF_LIST }, ctx);
  assert.equal(r.ok, false);
  assert.equal(r.error, "refused");
  assert.equal(calls(), 0, "executor/fetch must not run");
  assert.ok(events.find((e) => e.type === "refusal"));
  assert.ok(!events.find((e) => e.type === "approval_request"));
});

test("a private-host URL is refused outright", async () => {
  const { ctx, calls } = makeCtx();
  const r = await dispatchTool("web_fetch", { url: "http://169.254.169.254/latest/meta-data" }, ctx);
  assert.equal(r.error, "refused");
  assert.equal(calls(), 0);
});

test("denying the approval blocks the fetch", async () => {
  const { ctx, events, calls } = makeCtx({ approve: false });
  const r = await dispatchTool("web_fetch", { url: ALLOWED }, ctx);
  assert.equal(r.error, "approval_denied");
  assert.equal(calls(), 0);
  assert.ok(events.find((e) => e.type === "approval_decision" && e.data.approved === false));
});

test("oversized responses are truncated to the byte cap", async () => {
  const big = "x".repeat(config.maxFetchBytes + 50);
  const fetchImpl = async (url) => ({ url, status: 200, headers: { get: () => "text/plain" }, text: async () => big });
  const { ctx } = makeCtx({ approve: true, fetchImpl });
  const r = await dispatchTool("web_fetch", { url: ALLOWED }, ctx);
  assert.equal(r.output.truncated, true);
  assert.equal(r.output.body.length, config.maxFetchBytes);
});

test("a redirect that lands off-allow-list is blocked", async () => {
  const fetchImpl = async () => ({
    url: "https://evil.example.com/landing", // final URL after redirect
    status: 200,
    headers: { get: () => "text/html" },
    text: async () => "gotcha",
  });
  const { ctx } = makeCtx({ approve: true, fetchImpl });
  const r = await dispatchTool("web_fetch", { url: ALLOWED }, ctx);
  assert.equal(r.ok, false);
  assert.equal(r.error, "blocked_redirect");
});

test("the discovery capability maps to exactly web_fetch", () => {
  assert.deepEqual(resolveToolNames({ capabilities: ["discovery"] }), ["web_fetch"]);
});
