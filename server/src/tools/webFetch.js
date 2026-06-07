// web_fetch tool (Phase B — discovery). Fetches a URL from an approved discovery source so
// a client-facing persona can find leads in public job feeds/APIs. Defense in depth:
//   - gates.js refuses off-allowlist/private/bad-scheme URLs BEFORE any prompt, and gates
//     allowed ones for human approval (network egress);
//   - this executor re-validates the URL (and the FINAL url after redirects), enforces a
//     timeout and a response size cap, and returns the body as UNTRUSTED text.
// `fetchImpl` is injectable via ctx for tests (mirrors the Groq adapter).

import { config } from "../config.js";
import { classifyUrl } from "../safety/netPolicy.js";

export async function webFetch(args, ctx) {
  const verdict = classifyUrl(args.url, config.discoveryAllowlist);
  if (!verdict.ok) return { ok: false, error: "blocked_url", detail: verdict.reason };

  const fetchImpl = ctx?.fetchImpl || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.fetchTimeoutMs);
  try {
    const res = await fetchImpl(verdict.url.toString(), {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": config.discoveryUserAgent,
        Accept: "application/json, text/*;q=0.9, */*;q=0.5",
      },
    });

    // A redirect could aim off-allowlist or at a private host — re-validate the final URL.
    if (res.url) {
      const finalVerdict = classifyUrl(res.url, config.discoveryAllowlist);
      if (!finalVerdict.ok) return { ok: false, error: "blocked_redirect", detail: finalVerdict.reason };
    }

    const raw = await res.text();
    const cap = config.maxFetchBytes;
    const truncated = raw.length > cap;
    return {
      ok: true,
      output: {
        url: res.url || verdict.url.toString(),
        status: res.status,
        contentType: res.headers?.get?.("content-type") || null,
        truncated,
        body: truncated ? raw.slice(0, cap) : raw,
      },
    };
  } catch (e) {
    if (e.name === "AbortError") return { ok: false, error: "timeout" };
    return { ok: false, error: "fetch_failed", detail: e.message };
  } finally {
    clearTimeout(timer);
  }
}
