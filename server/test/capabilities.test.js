// Phase A Slice 1: role capabilities → tool access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveToolNames, CAPABILITY_TOOLS, ALL_CAPABILITIES } from "../src/agent/capabilities.js";
import { TOOL_NAMES } from "../src/tools/registry.js";
import { CRM_TOOL_NAMES } from "../src/tools/crm.js";
import { OUTREACH_TOOL_NAMES } from "../src/tools/sendEmail.js";
import { NOTIFY_TOOL_NAMES } from "../src/tools/notifyHuman.js";

test("coding capability grants all four sandbox tools", () => {
  const names = resolveToolNames({ capabilities: ["coding"] });
  assert.deepEqual(names, ["read_file", "write_file", "list_dir", "run_command"]);
});

test("workspace_docs grants read/write/list but NOT run_command", () => {
  const names = resolveToolNames({ capabilities: ["workspace_docs"] });
  assert.deepEqual(names, ["read_file", "write_file", "list_dir"]);
  assert.ok(!names.includes("run_command"));
});

test("crm capability grants exactly the CRM tools (wired in Slice 2)", () => {
  assert.deepEqual(resolveToolNames({ capabilities: ["crm"] }).sort(), [...CRM_TOOL_NAMES].sort());
});

test("discovery capability grants web_fetch (wired in Phase B)", () => {
  assert.deepEqual(resolveToolNames({ capabilities: ["discovery"] }), ["web_fetch"]);
});

test("outreach capability grants the email tools (wired in Phase C)", () => {
  assert.deepEqual(resolveToolNames({ capabilities: ["outreach"] }).sort(), [...OUTREACH_TOOL_NAMES].sort());
});

test("notify capability grants notify_human (wired in Phase E)", () => {
  assert.deepEqual(resolveToolNames({ capabilities: ["notify"] }), [...NOTIFY_TOOL_NAMES]);
});

test("a persona with NO capabilities field gets ALL tools (legacy behavior)", () => {
  assert.deepEqual(resolveToolNames({ persona: "x" }), [...TOOL_NAMES]);
  assert.deepEqual(resolveToolNames(undefined), [...TOOL_NAMES]);
});

test("capabilities union is de-duplicated and follows registry order", () => {
  const names = resolveToolNames({ capabilities: ["workspace_docs", "coding"] });
  assert.deepEqual(names, ["read_file", "write_file", "list_dir", "run_command"]);
});

test("unknown capability names are ignored", () => {
  const names = resolveToolNames({ capabilities: ["workspace_docs", "totally-made-up"] });
  assert.deepEqual(names, ["read_file", "write_file", "list_dir"]);
});

test("every declared capability maps to known tool names only", () => {
  for (const cap of ALL_CAPABILITIES) {
    for (const t of CAPABILITY_TOOLS[cap]) {
      assert.ok(TOOL_NAMES.includes(t), `${cap} references unknown tool ${t}`);
    }
  }
});
