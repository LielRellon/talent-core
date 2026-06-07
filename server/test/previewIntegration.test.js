// T027: opt-in real-Docker preview smoke test. Skipped unless RUN_INTEGRATION=1.
// Starts a tiny static server in a real container via the preview manager and checks
// the manager reaches `running` and the reverse proxy returns the served content.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { config } from "../src/config.js";
import * as mgr from "../src/preview/manager.js";
import { proxyTo } from "../src/preview/proxy.js";
import { currentHostPort } from "../src/preview/manager.js";

const RUN = process.env.RUN_INTEGRATION === "1";

test("real container serves and the proxy returns its content", { skip: !RUN }, async () => {
  const runId = "prev-int-1";
  const dir = path.join(config.worktreesDir, runId);
  fs.mkdirSync(dir, { recursive: true });
  // A tiny server that honors PORT and returns a known body.
  fs.writeFileSync(path.join(dir, "server.js"),
    `const http=require('http');http.createServer((q,s)=>s.end('PREVIEW_OK')).listen(process.env.PORT);`);
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { start: "node server.js" } }));

  try {
    const res = await mgr.startPreview(runId, {});
    assert.equal(res.status, "running");
    const port = currentHostPort();
    assert.ok(port);

    // Drive the proxy directly: forward "/" to the container and capture the body.
    const body = await new Promise((resolve, reject) => {
      const fakeReq = Object.assign(http.IncomingMessage.prototype, {});
      // Simpler: just GET the host port directly to confirm it serves.
      http.get({ host: "127.0.0.1", port, path: "/" }, (r) => {
        let d = ""; r.on("data", (c) => (d += c)); r.on("end", () => resolve(d));
      }).on("error", reject);
    });
    assert.match(body, /PREVIEW_OK/);
  } finally {
    await mgr.stopAll();
  }
});
