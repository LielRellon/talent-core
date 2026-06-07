// HTTP client for the backend agent runtime. Local-only by default (FR-017).
// No host secret reads — only talks to the configured backendUrl.

export class ApiError extends Error {
  constructor(code, status, detail) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

async function parse(res) {
  let body = {};
  try { body = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new ApiError(body.error || `http_${res.status}`, res.status, body.detail);
  return body;
}

export function makeApi(baseUrl) {
  const base = baseUrl.replace(/\/$/, "");
  return {
    baseUrl: base,
    async startRun(body) {
      const res = await fetch(`${base}/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return parse(res);
    },
    async getRun(runId) {
      return parse(await fetch(`${base}/runs/${runId}`));
    },
    async decideApproval(runId, callId, approved) {
      const res = await fetch(`${base}/runs/${runId}/approvals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callId, approved }),
      });
      return parse(res);
    },
  };
}
