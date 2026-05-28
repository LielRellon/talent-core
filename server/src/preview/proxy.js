// Reverse-proxy a request to the running preview container's localhost port, so the
// browser can iframe it same-origin (via the Vite /api/agent proxy → backend → here).
import http from "node:http";

/**
 * Forward `req` to http://127.0.0.1:<hostPort><restPath> and stream the response.
 * @param req incoming node:http request
 * @param res node:http response to write to
 * @param hostPort the preview container's published host port
 * @param restPath path after stripping the /preview prefix (defaults to req.url)
 */
export function proxyTo(req, res, hostPort, restPath) {
  const path = restPath || "/";
  const proxyReq = http.request(
    { host: "127.0.0.1", port: hostPort, method: req.method, path, headers: { ...req.headers, host: `127.0.0.1:${hostPort}` } },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "preview_unreachable" }));
  });
  req.pipe(proxyReq);
}
