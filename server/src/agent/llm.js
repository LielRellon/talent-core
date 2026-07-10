// Groq adapter for tool-calling (FR-005). Thin wrapper over the chat-completions REST
// endpoint via fetch — no SDK dependency. The API key is read from config and is never
// logged or returned (FR-014). Injectable: tests pass a stub `complete` instead.

import { config } from "../config.js";
import { toolsForLLM } from "../tools/registry.js";
import { logModelFailure } from "./modelLog.js";

/** Resolve a user model choice into a usable id and whether auto-fallback is allowed. */
export function resolveModelChoice(choice) {
  const c = config.allowedModelChoices.includes(choice) ? choice : config.defaultModelChoice;
  if (c === "auto") return { model: config.model, autoFallback: true };
  return { model: c, autoFallback: false };
}

/**
 * Create an LLM client. `modelChoice` is one of config.allowedModelChoices.
 * In "auto", a 429 rate-limit transparently switches the run to the fast model.
 * @returns {{ complete(messages) => Promise<{ message, usage }>, currentModel: () => string }}
 */
export function createGroqLLM({
  apiKey = config.groqApiKey,
  modelChoice = config.defaultModelChoice,
  fetchImpl = fetch,
  tools,
  context = {},        // { runId, personaId } — attached to failure-log entries
  logFailure = logModelFailure, // injectable for tests
} = {}) {
  const resolved = resolveModelChoice(modelChoice);
  let model = resolved.model;
  let canFallback = resolved.autoFallback;
  // Tool definitions this client offers. Defaults to all tools; the run manager passes a
  // persona-scoped subset. An empty set means a no-tools (text-only) persona.
  const toolDefs = tools || toolsForLLM();
  const otherModel = () => (model === config.fastModel ? config.model : config.fastModel);

  return {
    currentModel: () => model,
    async complete(messages) {
      if (!apiKey) {
        const e = new Error("missing_api_key");
        e.code = "missing_api_key";
        throw e;
      }
      // Retry transient failures. A 429 (auto) downgrades to the fast model once. A
      // tool_use_failed (the model emitted a malformed tool call) is a capability glitch —
      // retrying the SAME model rarely helps, so we switch to the other model once. Every
      // failure (and any eventual recovery) is logged for frequency analysis.
      const maxAttempts = 5;
      const tried = new Set();
      for (let attempt = 1; ; attempt++) {
        tried.add(model);
        const body = { model, messages, max_tokens: 1024 };
        // Only advertise tools when the persona has any — Groq rejects an empty tools array.
        if (toolDefs.length) {
          body.tools = toolDefs;
          body.tool_choice = "auto";
        }
        const res = await fetchImpl(`${config.groqBaseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(body),
        });
        if (res.ok) {
          const data = await res.json();
          const choice = data.choices?.[0];
          if (attempt > 1) logFailure({ ...context, event: "recovered", model, attempts: attempt });
          return { message: choice?.message ?? { role: "assistant", content: "" }, usage: data.usage ?? { total_tokens: 0 } };
        }
        const text = await res.text().catch(() => "");
        const toolFail = res.status === 400 && text.includes("tool_use_failed");
        const kind = res.status === 429 ? "rate_limit" : toolFail ? "tool_use_failed" : res.status >= 500 ? "server_error" : "other";
        const rateFallback = res.status === 429 && canFallback && model !== config.fastModel;
        const retryable = toolFail || res.status >= 500 || rateFallback;
        const willRetry = retryable && attempt < maxAttempts;
        logFailure({ ...context, event: "error", kind, status: res.status, model, attempt, willRetry, detail: text.slice(0, 200) });

        if (rateFallback) {
          model = config.fastModel;
          canFallback = false; // only switch on rate limit once
          continue;
        }
        if (willRetry) {
          // Malformed tool call → try the other model once instead of hammering this one.
          if (toolFail && !tried.has(otherModel())) model = otherModel();
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        const e = new Error(`groq_error_${res.status}`); // never include the API key
        e.code = "groq_error";
        e.detail = text.slice(0, 300);
        throw e;
      }
    },
  };
}
