# Quickstart: Live Preview Pane

## Run it

```bash
npm run start:server     # terminal 1 → :8787 (Docker must be running)
npm run dev              # terminal 2 → :5173
```

## Build an app, then preview it

1. Run Console → pick an employee → task, e.g.:
   *"Create a tiny Node HTTP server in server.js that listens on process.env.PORT and responds 'Hello from the agent'. Add an npm start script. Do not install anything."*
2. After it finishes, open the **Preview** tab (right pane, beside Files).
3. The start command is prefilled if detected (`npm start`). Click **Start**.
4. Status goes `starting → running`; the app appears in the iframe. Interact with it.
5. Change a file (new run) and click **Refresh** to reload the iframe.
6. Click **Stop** — the container is removed, port freed.

> The app MUST bind `process.env.PORT` (the preview injects `PORT`). If it hardcodes a port, the
> preview won't be reachable → it resolves to `failed` with logs.

## Verify the safety properties

```bash
# only one localhost-bound port, no host secrets:
docker ps --filter name=talentcore-preview --format '{{.Names}} {{.Ports}}'   # → 127.0.0.1:<port>->3000
docker inspect talentcore-preview-<runId> --format '{{json .Config.Env}}'      # → PORT only, no GROQ_API_KEY

# no orphans after stop / backend shutdown:
# (Stop in UI, or Ctrl+C the backend) then:
docker ps --filter name=talentcore-preview     # → empty
```

- Agent can't start a preview — there's no agent tool for it; only the UI button starts one.
- A start command that never serves → `failed` within the start timeout (no infinite spinner).
- Lifetime ceiling auto-stops a long-running preview.

## Tests

```bash
node --test 'server/test/**/*.test.js'          # incl. preview manager (fake runner): state machine,
                                                #   single-preview, lifetime, teardown, orphan sweep,
                                                #   NO host secret in runner args
RUN_INTEGRATION=1 node --test 'server/test/**/*.test.js'   # also real-Docker preview + proxy smoke
npm run test:ui                                 # usePreview + PreviewPanel
```
