// Phase A Slice 1: role-specific system prompts + persona roster integrity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt, PROMPT_PROFILES } from "../src/agent/prompts.js";
import { resolveToolNames, ALL_CAPABILITIES } from "../src/agent/capabilities.js";
import { listPersonas, getPersona } from "../src/agent/personas.js";

const FOUR = ["read_file", "write_file", "list_dir", "run_command"];

test("engineering profile keeps the software-engineer framing and node:test guidance", () => {
  const p = { persona: "P", promptProfile: "engineering" };
  const out = buildSystemPrompt(p, "do work", FOUR);
  assert.ok(out.includes("autonomous software engineer"));
  assert.ok(out.includes("node --test"));
  assert.ok(out.includes("read_file, write_file, list_dir, run_command"));
  assert.ok(out.endsWith("TASK: do work"));
});

test("missing/unknown promptProfile falls back to engineering (legacy behavior)", () => {
  const noProfile = buildSystemPrompt({ persona: "P" }, "t", FOUR);
  const bogus = buildSystemPrompt({ persona: "P", promptProfile: "nope" }, "t", FOUR);
  assert.ok(noProfile.includes("autonomous software engineer"));
  assert.equal(noProfile, bogus);
});

test("office profile is document-focused and explicitly cannot reach outside", () => {
  const out = buildSystemPrompt({ persona: "P", promptProfile: "office" }, "t", ["read_file", "write_file", "list_dir"]);
  assert.ok(out.includes("AI employee at Talent Core"));
  assert.ok(!out.includes("autonomous software engineer"));
  assert.ok(/NO ability to send anything outside/.test(out));
  assert.ok(out.includes("read_file, write_file, list_dir"));
});

test("client_facing profile enforces disclosure, draft mode, and no commitments", () => {
  const out = buildSystemPrompt({ persona: "P", promptProfile: "client_facing" }, "t", ["read_file", "write_file", "list_dir"]);
  assert.ok(/disclose that you are an AI assistant/i.test(out));
  assert.ok(out.includes("DRAFT MODE"));
  assert.ok(/NEVER promise or commit/i.test(out));
  assert.ok(/UNTRUSTED/.test(out));
});

test("client_facing with send/CRM tools switches to gated-send + leadId threading", () => {
  const out = buildSystemPrompt(
    { persona: "P", promptProfile: "client_facing" },
    "t",
    ["read_file", "write_file", "list_dir", "web_fetch", "crm_record_lead", "crm_log_outreach", "send_email", "notify_human"],
  );
  assert.ok(/SENDING IS GATED/.test(out), "gated-send language for personas that can send");
  assert.ok(!out.includes("DRAFT MODE"), "no draft-mode contradiction when send_email is available");
  assert.ok(/pass that id as\s+`leadId`/.test(out) || /leadId/.test(out), "instructs threading outreach via leadId");
  assert.ok(/SYSTEM OF RECORD/.test(out));
});

test("no-tools persona gets a text-only tool line", () => {
  const out = buildSystemPrompt({ persona: "P", promptProfile: "client_facing" }, "t", []);
  assert.ok(out.includes("no tools available"));
});

test("the new Business Development persona exists and is client-facing", () => {
  const bd = getPersona("bd");
  assert.ok(bd, "bd persona must exist");
  assert.equal(bd.promptProfile, "client_facing");
  assert.ok(bd.capabilities.includes("discovery"));
});

test("every persona declares a valid promptProfile and known capabilities", () => {
  for (const p of listPersonas()) {
    assert.ok(PROMPT_PROFILES.includes(p.promptProfile), `${p.id} has invalid promptProfile ${p.promptProfile}`);
    assert.ok(Array.isArray(p.capabilities) && p.capabilities.length > 0, `${p.id} must declare capabilities`);
    for (const cap of p.capabilities) {
      assert.ok(ALL_CAPABILITIES.includes(cap), `${p.id} references unknown capability ${cap}`);
    }
    // Engineering personas must retain the full coding toolset (live-coding feature depends on it).
    if (p.promptProfile === "engineering") {
      assert.deepEqual(resolveToolNames(p), FOUR, `${p.id} engineering persona must keep all four tools`);
    }
  }
});
