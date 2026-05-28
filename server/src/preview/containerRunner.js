// Real Docker container runner for previews. Long-running + detached, with a single
// localhost-bound published port and ONLY a PORT env var (no host secrets). Isolated to
// the run's worktree. This is the injectable interface the manager depends on; tests
// substitute a fake so the manager's state machine runs without Docker.

import { execFile, spawn } from "node:child_process";
import { config } from "../config.js";

function execFileP(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15000, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; return reject(err); }
      resolve({ stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

/**
 * Build the `docker run` argv for a preview. Pure + exported so the safety-critical
 * shape is unit-testable: workspace-only mount, ONE 127.0.0.1-bound port, ONLY `-e PORT`
 * (no host env/secrets).
 */
export function buildRunArgs({ name, worktree, hostPort, ctrPort, command, image = config.previewImage }) {
  return [
    "run", "-d", "--rm",
    "--name", name,
    "-v", `${worktree}:/workspace`,
    "-w", "/workspace",
    "-p", `127.0.0.1:${hostPort}:${ctrPort}`,
    "-e", `PORT=${ctrPort}`,
    image,
    "sh", "-lc", command,
  ];
}

export const dockerRunner = {
  /**
   * Start a detached preview container. The argv carries ONLY `-e PORT` (no host
   * environment / secrets), one 127.0.0.1-bound published port, and the worktree mount.
   */
  async start(opts) {
    const args = buildRunArgs(opts);
    await execFileP("docker", args);
    return { name: opts.name, args };
  },

  /** Follow container logs into `onLine`. Returns a stop function. */
  logs(name, onLine) {
    const child = spawn("docker", ["logs", "-f", name]);
    const handle = (buf) => buf.toString().split("\n").forEach((l) => l && onLine(l));
    child.stdout.on("data", handle);
    child.stderr.on("data", handle);
    return () => child.kill();
  },

  /** Force-remove the container; idempotent (ignore "no such container"). */
  async stop(name) {
    try { await execFileP("docker", ["rm", "-f", name]); } catch { /* already gone */ }
  },

  /** Remove any leftover preview containers (startup orphan sweep). */
  async sweep(prefix = config.previewNamePrefix) {
    try {
      const { stdout } = await execFileP("docker", ["ps", "-aq", "--filter", `name=${prefix}`]);
      const ids = stdout.split("\n").map((s) => s.trim()).filter(Boolean);
      if (ids.length) await execFileP("docker", ["rm", "-f", ...ids]);
    } catch { /* docker unavailable / nothing to sweep */ }
  },
};
