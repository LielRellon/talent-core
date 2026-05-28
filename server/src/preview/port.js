// Host port allocation + readiness polling for the preview.
import net from "node:net";

/** Allocate a free ephemeral host port (OS-assigned, then released for reuse). */
export function allocatePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Resolve true once `port` accepts a TCP connection, or false after timeoutMs. */
export function waitForReady(port, host = "127.0.0.1", timeoutMs = 30000, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tryOnce = () => {
      const sock = net.connect({ port, host });
      sock.setTimeout(2000);
      sock.on("connect", () => { sock.destroy(); resolve(true); });
      const retry = () => {
        sock.destroy();
        if (Date.now() >= deadline) return resolve(false);
        setTimeout(tryOnce, intervalMs);
      };
      sock.on("error", retry);
      sock.on("timeout", retry);
    };
    tryOnce();
  });
}
