// Phase A Slice 2: CRM tools exercised through the real dispatch choke point.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventBus } from "../src/events/bus.js";
import { dispatchTool } from "../src/tools/dispatch.js";
import { makeLimitSet } from "../src/safety/limits.js";
import { createDataStore } from "../src/data/store.js";
import { resolveToolNames } from "../src/agent/capabilities.js";
import { CRM_TOOL_NAMES } from "../src/tools/crm.js";

function ctxWithStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crm-"));
  const bus = new EventBus("c1");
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
      store: createDataStore(dir), // injected per-test temp store
    },
  };
}

const recordLead = (ctx, args) => dispatchTool("crm_record_lead", args, ctx);

test("crm_record_lead creates a lead and logs tool_call + tool_result", async () => {
  const { ctx, events } = ctxWithStore();
  const r = await recordLead(ctx, { source: "upwork", name: "Acme Co", notes: "needs a mobile app" });
  assert.equal(r.ok, true);
  assert.equal(r.output.lead.status, "new");
  assert.ok(r.output.lead.id);
  assert.ok(events.find((e) => e.type === "tool_call" && e.data.name === "crm_record_lead"));
  assert.ok(events.find((e) => e.type === "tool_result" && e.data.ok === true));
});

test("crm_record_lead requires source and name (schema validation)", async () => {
  const { ctx } = ctxWithStore();
  const r = await dispatchTool("crm_record_lead", { name: "x" }, ctx); // missing source
  assert.equal(r.ok, false);
  assert.equal(r.error, "invalid_args");
});

test("crm_update_lead rejects an invalid status, accepts a valid one", async () => {
  const { ctx } = ctxWithStore();
  const lead = (await recordLead(ctx, { source: "x", name: "Y" })).output.lead;
  const bad = await dispatchTool("crm_update_lead", { id: lead.id, status: "banana" }, ctx);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "invalid_status");
  const good = await dispatchTool("crm_update_lead", { id: lead.id, status: "qualified" }, ctx);
  assert.equal(good.output.lead.status, "qualified");
});

test("crm_update_lead on a missing lead returns lead_not_found", async () => {
  const { ctx } = ctxWithStore();
  const r = await dispatchTool("crm_update_lead", { id: "nope", notes: "x" }, ctx);
  assert.equal(r.error, "lead_not_found");
});

test("crm_search_leads filters by free text and by source", async () => {
  const { ctx } = ctxWithStore();
  await recordLead(ctx, { source: "upwork", name: "Acme", notes: "mobile app" });
  await recordLead(ctx, { source: "linkedin", name: "Globex", notes: "website" });
  const byText = await dispatchTool("crm_search_leads", { query: "mobile" }, ctx);
  assert.equal(byText.output.count, 1);
  assert.equal(byText.output.leads[0].name, "Acme");
  const bySource = await dispatchTool("crm_search_leads", { source: "linkedin" }, ctx);
  assert.equal(bySource.output.count, 1);
});

test("crm_log_outreach drafts an outbound message (draft:true) and appends to a thread", async () => {
  const { ctx } = ctxWithStore();
  const lead = (await recordLead(ctx, { source: "x", name: "Y" })).output.lead;
  const r = await dispatchTool(
    "crm_log_outreach",
    { leadId: lead.id, channel: "email", subject: "Hello", body: "I am an AI assistant for Talent Core..." },
    ctx,
  );
  assert.equal(r.ok, true);
  const msg = r.output.conversation.messages[0];
  assert.equal(msg.direction, "outbound");
  assert.equal(msg.draft, true, "draft mode — never auto-sent");
  assert.equal(msg.author, "bd");
  const r2 = await dispatchTool(
    "crm_log_outreach",
    { leadId: lead.id, channel: "email", body: "follow up", conversationId: r.output.conversationId },
    ctx,
  );
  assert.equal(r2.output.conversation.messages.length, 2);
});

test("crm_log_outreach on a missing lead returns lead_not_found", async () => {
  const { ctx } = ctxWithStore();
  const r = await dispatchTool("crm_log_outreach", { leadId: "nope", channel: "email", body: "x" }, ctx);
  assert.equal(r.error, "lead_not_found");
});

test("crm_record_job ties a proposed job to a lead; crm_get_lead returns it", async () => {
  const { ctx } = ctxWithStore();
  const lead = (await recordLead(ctx, { source: "x", name: "Y" })).output.lead;
  const job = await dispatchTool("crm_record_job", { leadId: lead.id, title: "Build app" }, ctx);
  assert.equal(job.output.job.status, "proposed");
  const got = await dispatchTool("crm_get_lead", { id: lead.id }, ctx);
  assert.equal(got.output.jobs.length, 1);
  assert.equal(got.output.jobs[0].title, "Build app");
});

test("the crm capability maps to exactly the CRM tools", () => {
  assert.deepEqual(resolveToolNames({ capabilities: ["crm"] }).sort(), [...CRM_TOOL_NAMES].sort());
});
