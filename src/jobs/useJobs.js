// State + actions for the Jobs panel (Phase D delegation UI). Lists jobs, loads one job with
// its subtask plan, and drives the human-gated lifecycle: create (proposed) -> win -> delegate
// (one run) OR plan + run-plan (DAG). Polls the selected job while a run is in progress.
import { useCallback, useEffect, useState } from "react";
import * as api from "../runtime/api.js";

export function useJobs() {
  const [jobs, setJobs] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null); // { job, tasks } | null
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const refreshList = useCallback(async () => {
    try {
      const { jobs: list } = await api.listJobs();
      setJobs(list || []);
    } catch (e) {
      setError(e.detail || e.code || "Failed to load jobs.");
    }
  }, []);

  const loadDetail = useCallback(async (id) => {
    try {
      setDetail(await api.getJob(id));
    } catch (e) {
      setError(e.detail || e.code || "Failed to load job.");
    }
  }, []);

  const select = useCallback((id) => {
    setSelectedId(id);
    setDetail(null);
    setError(null);
    if (id) loadDetail(id);
  }, [loadDetail]);

  // Run an action, then refresh both the list and the open job. Errors surface, don't throw out.
  const act = useCallback(async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refreshList();
      if (selectedId) await loadDetail(selectedId);
    } catch (e) {
      setError(e.detail || e.code || "Action failed.");
    } finally {
      setBusy(false);
    }
  }, [refreshList, loadDetail, selectedId]);

  const createJob = useCallback(async (body) => {
    setBusy(true);
    setError(null);
    try {
      const { job } = await api.createJob(body);
      await refreshList();
      setSelectedId(job.id);
      setDetail({ job, tasks: [] });
    } catch (e) {
      setError(e.detail || e.code || "Failed to create job.");
    } finally {
      setBusy(false);
    }
  }, [refreshList]);

  const win = useCallback((id, persona) => act(() => api.winJob(id, persona)), [act]);
  const delegate = useCallback((id, persona) => act(() => api.delegateJob(id, persona)), [act]);
  const plan = useCallback((id, subtasks) => act(() => api.planJob(id, subtasks)), [act]);
  const runPlan = useCallback((id) => act(() => api.runJobPlan(id)), [act]);

  useEffect(() => {
    refreshList();
  }, [refreshList]);

  // While the selected job is running, poll for status/subtask updates.
  const inProgress = detail?.job?.status === "in_progress";
  useEffect(() => {
    if (!selectedId || !inProgress) return undefined;
    const timer = setInterval(() => {
      loadDetail(selectedId);
      refreshList();
    }, 2000);
    return () => clearInterval(timer);
  }, [selectedId, inProgress, loadDetail, refreshList]);

  return { jobs, selectedId, detail, error, busy, select, createJob, win, delegate, plan, runPlan, refreshList };
}
