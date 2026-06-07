// Live preview panel: Start/Stop, status, command override, iframe (same-origin proxy),
// refresh, and a collapsible log view.
import { useEffect, useState } from "react";
import { usePreview } from "./usePreview.js";
import { PREVIEW_URL } from "../runtime/api.js";

const STATUS_LABEL = {
  idle: "Not running", starting: "Starting…", running: "Running",
  failed: "Failed", stopped: "Stopped",
};

export default function PreviewPanel({ runId }) {
  const { state, iframeKey, start, stop, refresh } = usePreview(runId);
  const [command, setCommand] = useState("");
  const [showLogs, setShowLogs] = useState(false);

  // Prefill the command field from backend detection when it reports one.
  useEffect(() => { if (state.command) setCommand(state.command); }, [state.command]);

  const running = state.status === "running";
  const busy = state.status === "starting";

  return (
    <div className="preview">
      <div className="preview-bar">
        <span className={`preview-status status-${state.status}`}>
          <span className="status-dot" /> {STATUS_LABEL[state.status] || state.status}
        </span>
        {!running && !busy && (
          <button className="btn-start" onClick={() => start(command || undefined)}>Start preview</button>
        )}
        {(running || busy) && <button className="btn-reject" onClick={stop}>Stop</button>}
        {running && <button className="link-btn" onClick={refresh}>Refresh</button>}
        <button className="link-btn" onClick={() => setShowLogs((s) => !s)}>{showLogs ? "Hide logs" : "Logs"}</button>
      </div>

      {!running && (
        <label className="field preview-cmd">
          <span>Start command</span>
          <input
            value={command}
            placeholder="e.g. npm start (app must bind process.env.PORT)"
            onChange={(e) => setCommand(e.target.value)}
            disabled={busy}
          />
        </label>
      )}

      {state.status === "failed" && (
        <div className="preview-error">Preview failed{state.error ? `: ${state.error}` : ""}. Check logs.</div>
      )}

      {showLogs && (
        <pre className="preview-logs">{(state.logsTail || []).join("\n") || "(no logs yet)"}</pre>
      )}

      <div className="preview-frame">
        {running ? (
          <iframe key={iframeKey} title="preview" src={PREVIEW_URL} />
        ) : (
          <div className="preview-placeholder">
            {busy ? "Starting the app…" : "Start the preview to view the agent's app here."}
          </div>
        )}
      </div>
    </div>
  );
}
