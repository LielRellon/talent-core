// Detect a start command from a workspace's package.json. Prefer `dev`, then `start`.
// Returns null when neither exists (the UI then requires a user-supplied command).
import fs from "node:fs";
import path from "node:path";

/** @returns {{ command: string, source: "dev"|"start" } | null} */
export function detectStartCommand(worktreeRoot) {
  const pkgPath = path.join(worktreeRoot, "package.json");
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  } catch {
    return null;
  }
  const scripts = pkg.scripts || {};
  if (scripts.dev) return { command: "npm run dev", source: "dev" };
  if (scripts.start) return { command: "npm start", source: "start" };
  return null;
}
