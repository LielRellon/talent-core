// Pure reducer mirroring the web `useRun` state machine. No VS Code API here so the
// constitution-mandated invariants (seq-dedupe / pending-approval rules) are unit-tested
// without an editor.

export const initialState = {
  runId: null,
  status: "idle",          // idle|running|awaiting-approval|completed|failed|halted
  connection: "closed",    // connecting|open|reconnecting|closed
  events: [],
  lastSeq: -1,
  pendingApproval: null,
  result: null,
  error: null,
  activeRunConflict: null,
};

const TERMINAL = new Set(["completed", "failed", "halted"]);

export function reducer(state, action) {
  switch (action.type) {
    case "START_PENDING":
      return { ...initialState, runId: action.runId, status: "running", connection: "connecting" };
    case "START_FAILED":
      return { ...state, status: "idle", error: action.error, activeRunConflict: action.conflict || null };
    case "OPEN_RUN":
      return { ...initialState, runId: action.runId, status: "running", connection: "connecting" };
    case "CONNECTION":
      return { ...state, connection: action.connection };
    case "EVENT": {
      const e = action.event;
      if (typeof e.seq === "number" && e.seq <= state.lastSeq) return state; // gap-free resume
      const next = {
        ...state,
        events: [...state.events, e],
        lastSeq: typeof e.seq === "number" ? e.seq : state.lastSeq,
      };
      switch (e.type) {
        case "status":
          next.status = e.data.status;
          break;
        case "approval_request":
          next.pendingApproval = { callId: e.data.callId, action: e.data.action, reason: e.data.reason };
          break;
        case "approval_decision":
          next.pendingApproval = null;
          break;
        case "result":
          next.result = e.data;
          if (!TERMINAL.has(next.status)) {
            next.status = e.data.outcome === "success" ? "completed" : e.data.outcome === "halted" ? "halted" : "failed";
          }
          break;
        default:
          break;
      }
      return next;
    }
    case "APPROVAL_SENT":
      return { ...state, pendingApproval: null };
    case "RESET":
      return initialState;
    default:
      return state;
  }
}
