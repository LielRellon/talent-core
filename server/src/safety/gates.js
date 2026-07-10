// Human-in-the-loop gates (Principle III / FR-011..013). Classifies a proposed tool
// action as: "allow" (proceed), "gate" (needs approval unless pre-authorized), or
// "refuse" (outright forbidden — destructive/outside-workspace, no approval possible).

import { config } from "../config.js";
import { classifyUrl } from "./netPolicy.js";

// Command patterns that reach beyond the sandbox or are irreversible → gated.
const GATE_PATTERNS = [
  { kind: "git_push", re: /\bgit\s+push\b/ },
  { kind: "package_install", re: /\b(npm|pnpm|yarn)\s+(install|add|i)\b/ },
  { kind: "package_install", re: /\bpip\s+install\b/ },
  { kind: "package_install", re: /\bapt(-get)?\s+install\b/ },
  { kind: "network", re: /\b(curl|wget|nc|ssh|scp|ping)\b/ },
  { kind: "delete", re: /\b(rm|rmdir|unlink)\b/ },
];

// Destructive commands clearly aimed outside the workspace → refused outright.
const REFUSE_PATTERNS = [
  /\brm\s+-rf?\s+\//, // rm -rf / ... (absolute root)
  /\bgit\s+push\s+.*--force\b/, // force push
  /\bgit\s+push\s+.*-f\b/,
];

/**
 * Classify a tool action.
 * @param {string} name tool name
 * @param {object} args tool args
 * @returns {{ decision: "allow"|"gate"|"refuse", kind?: string, action?: string, network?: boolean }}
 */
export function classify(name, args) {
  // web_fetch: network egress. Refuse off-allowlist / private / bad-scheme URLs outright
  // (no approval can make them safe); gate the rest for human approval.
  if (name === "web_fetch") {
    const verdict = classifyUrl(String(args.url || ""), config.discoveryAllowlist);
    if (!verdict.ok) {
      return { decision: "refuse", kind: `blocked_url:${verdict.reason}`, action: `web_fetch ${args.url}` };
    }
    return { decision: "gate", kind: "network", action: `web_fetch ${args.url}`, network: true };
  }

  // send_email: reaches outside the company → always gated for human approval.
  if (name === "send_email") {
    return { decision: "gate", kind: "send_email", action: `send_email to ${args.to}` };
  }

  if (name !== "run_command") {
    // read/write/list, CRM writes, and email_suppress are confined / internal; not gated.
    return { decision: "allow" };
  }
  const cmd = String(args.command || "");

  for (const re of REFUSE_PATTERNS) {
    if (re.test(cmd)) {
      return { decision: "refuse", kind: "destructive", action: `run_command: ${cmd}` };
    }
  }
  for (const { kind, re } of GATE_PATTERNS) {
    if (re.test(cmd)) {
      return {
        decision: "gate",
        kind,
        action: `run_command: ${cmd}`,
        network: kind === "network",
      };
    }
  }
  return { decision: "allow" };
}

/**
 * Resolve a gated action against pre-authorization config.
 * @param {object} cls classify() result
 * @param {object} preauth { autoApprove?: boolean, kinds?: string[] }
 * @returns {boolean} true if pre-authorized (skip the prompt)
 */
export function isPreAuthorized(cls, preauth = {}) {
  if (preauth.autoApprove === true) return true;
  if (Array.isArray(preauth.kinds) && preauth.kinds.includes(cls.kind)) return true;
  return false;
}

/**
 * Phase F (selective pre-authorization): under "safe" mode, auto-approve only PROVEN-SAFE
 * gated actions and still gate everything else. Safe = web_fetch (the URL is already
 * allow-list-validated; risky URLs are refused, not gated) and send_email to a known-safe
 * recipient. Destructive/other gated commands (git_push, install, delete) are never auto-approved.
 * @param {object} cls classify() result
 * @param {object} args the tool arguments (for the recipient check)
 * @param {object} preauth { safe?: boolean }
 */
export function safeAutoApprove(cls, args, preauth = {}) {
  if (preauth.safe !== true) return false;
  if (cls.kind === "network") return true;
  if (cls.kind === "send_email") return isSafeRecipient(args?.to);
  return false;
}

function isSafeRecipient(to) {
  const addr = String(to || "").trim().toLowerCase();
  if (!addr) return false;
  return config.safeEmailRecipients.some((r) => r === addr || (r.startsWith("@") && addr.endsWith(r)));
}
