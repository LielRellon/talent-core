// Preview state for one run: start/stop, poll status+logs while starting/running,
// and a refresh that reloads the iframe.
import { useCallback, useEffect, useRef, useState } from "react";
import { startPreview as apiStart, stopPreview as apiStop, getPreview as apiGet } from "../runtime/api.js";

const POLL_MS = 1500;
const ACTIVE = new Set(["starting", "running"]);

export function usePreview(runId) {
  const [state, setState] = useState({ status: "idle", command: "", logsTail: [], error: null });
  const [iframeKey, setIframeKey] = useState(0);
  const pollRef = useRef(null);

  const stopPolling = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };

  const refreshStatus = useCallback(async () => {
    if (!runId) return;
    try {
      const r = await apiGet(runId);
      setState(r);
      if (!ACTIVE.has(r.status)) stopPolling();
    } catch { /* leave last state */ }
  }, [runId]);

  const startPolling = useCallback(() => {
    stopPolling();
    pollRef.current = setInterval(refreshStatus, POLL_MS);
  }, [refreshStatus]);

  const start = useCallback(async (command) => {
    if (!runId) return;
    setState((s) => ({ ...s, status: "starting", error: null }));
    try {
      const r = await apiStart(runId, command);
      setState(r);
      if (ACTIVE.has(r.status)) startPolling();
    } catch (e) {
      setState((s) => ({ ...s, status: "failed", error: e.code || "start_failed" }));
    }
  }, [runId, startPolling]);

  const stop = useCallback(async () => {
    if (!runId) return;
    stopPolling();
    try { await apiStop(runId); } catch { /* ignore */ }
    setState((s) => ({ ...s, status: "stopped" }));
  }, [runId]);

  const refresh = useCallback(() => setIframeKey((k) => k + 1), []);

  // Load current preview status when the run changes; clean up polling on unmount.
  useEffect(() => {
    if (runId) refreshStatus();
    return stopPolling;
  }, [runId, refreshStatus]);

  return { state, iframeKey, start, stop, refresh };
}
