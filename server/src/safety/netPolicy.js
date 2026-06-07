// Network egress policy for discovery (Phase B). The web_fetch tool may reach ONLY an
// allow-list of legitimate sources, over http(s), and NEVER private/loopback/link-local
// hosts. This is an SSRF defense: agents read untrusted content (job posts, replies) and
// could be prompt-injected into requesting internal services or cloud metadata.

/** Normalize an allow-list given as an array or comma-separated string. */
export function parseAllowlist(value) {
  const arr = Array.isArray(value) ? value : String(value || "").split(",");
  return arr.map((h) => h.trim().toLowerCase()).filter(Boolean);
}

function isPrivateIPv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata 169.254.169.254
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/** True if a hostname points at a private/loopback/link-local address (never fetchable). */
export function isPrivateHost(hostname) {
  let host = String(hostname || "").toLowerCase();
  host = host.replace(/^\[/, "").replace(/\]$/, ""); // strip IPv6 brackets
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "0.0.0.0" || host === "::" || host === "::1") return true;
  // IPv6 link-local (fe80::/10) and unique-local (fc00::/7)
  if (host.startsWith("fe80") || host.startsWith("fc") || host.startsWith("fd")) return true;
  return isPrivateIPv4(host);
}

function hostAllowed(host, allowlist) {
  return allowlist.some((a) => host === a || host.endsWith("." + a));
}

/**
 * Decide whether a URL may be fetched.
 * @returns {{ ok: true, url: URL }} or {{ ok: false, reason: string }}
 */
export function classifyUrl(rawUrl, allowlistInput) {
  const allowlist = parseAllowlist(allowlistInput);
  let u;
  try {
    u = new URL(String(rawUrl));
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reason: "bad_scheme" };
  const host = u.hostname.toLowerCase();
  if (isPrivateHost(host)) return { ok: false, reason: "private_host" };
  if (allowlist.length === 0) return { ok: false, reason: "no_allowlist" };
  if (!hostAllowed(host, allowlist)) return { ok: false, reason: "not_allowlisted" };
  return { ok: true, url: u };
}
