// Role capabilities → tool access. A persona declares `capabilities`; this resolves them to
// the concrete tool names that persona may use. Every capability below now maps to real,
// wired tools (the Phase A–E tool layers have landed): `coding`/`workspace_docs` use the
// sandbox tools, `crm` reads/writes the file-backed business-state store, `discovery` fetches
// approved sources, `outreach` sends email, and `notify` escalates to humans.
//
// Capability grants the TOOL; it does not bypass safety. Anything reaching the outside world
// (`web_fetch`, `send_email`) is still gated per-call at the dispatch choke point.
//
// Backward-compat: a persona with NO `capabilities` field gets ALL tools — exactly the
// pre-capabilities behavior, so existing engineering runs are unchanged.

import { TOOL_NAMES } from "../tools/registry.js";
import { CRM_TOOL_NAMES } from "../tools/crm.js";
import { OUTREACH_TOOL_NAMES } from "../tools/sendEmail.js";
import { NOTIFY_TOOL_NAMES } from "../tools/notifyHuman.js";

export const CAPABILITY_TOOLS = {
  // Full software-engineering toolset (read/write/list + shell). Engineering personas.
  coding: ["read_file", "write_file", "list_dir", "run_command"],
  // Draft documents/reports/proposals in the workspace — no shell. Office & client roles.
  workspace_docs: ["read_file", "write_file", "list_dir"],
  // Read/write the business-state store (leads, conversations, jobs). Client-facing roles.
  crm: [...CRM_TOOL_NAMES],
  // Fetch leads from approved public sources (gated + allow-listed). Phase B.
  discovery: ["web_fetch"],
  // Send email to leads (gated) + manage opt-outs. Phase C.
  outreach: [...OUTREACH_TOOL_NAMES],
  // Escalate to humans across team channels (Slack/Telegram/SMS/email). Phase E.
  notify: [...NOTIFY_TOOL_NAMES],
};

export const ALL_CAPABILITIES = Object.keys(CAPABILITY_TOOLS);

/**
 * Resolve the tool names a persona may use from its `capabilities` array.
 * Returns names in registry order, de-duplicated. A persona without a `capabilities`
 * array gets every tool (legacy behavior).
 * @param {{ capabilities?: string[] }} persona
 * @returns {string[]}
 */
export function resolveToolNames(persona) {
  if (!persona || !Array.isArray(persona.capabilities)) {
    return [...TOOL_NAMES];
  }
  const granted = new Set();
  for (const cap of persona.capabilities) {
    for (const t of CAPABILITY_TOOLS[cap] || []) granted.add(t);
  }
  return TOOL_NAMES.filter((n) => granted.has(n));
}
