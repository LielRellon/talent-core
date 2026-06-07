// Bundle the extension entry to CJS (vscode-host loadable) and copy webview assets.
import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const outdir = "out";
fs.rmSync(outdir, { recursive: true, force: true });
fs.mkdirSync(path.join(outdir, "webview"), { recursive: true });

await esbuild.build({
  entryPoints: ["src/extension.js"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  outfile: path.join(outdir, "extension.js"),
  sourcemap: true,
  logLevel: "info",
});

// Copy webview assets (HTML/CSS/JS) verbatim.
for (const f of ["index.html", "main.js", "main.css"]) {
  fs.copyFileSync(path.join("src/webview", f), path.join(outdir, "webview", f));
}
// VS Code loads the extension entry as CJS; this overrides the parent package.json
// (which is "type":"module") for everything emitted into out/.
fs.writeFileSync(path.join(outdir, "package.json"), JSON.stringify({ type: "commonjs" }, null, 2));
console.log("✓ extension build complete");
