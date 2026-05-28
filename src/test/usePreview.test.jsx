// T023: usePreview state transitions (mock api).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

vi.mock("../runtime/api.js", () => ({
  startPreview: vi.fn(),
  stopPreview: vi.fn(),
  getPreview: vi.fn(),
  PREVIEW_URL: "/api/agent/preview/",
}));
import { startPreview, stopPreview, getPreview } from "../runtime/api.js";
import { usePreview } from "../console/usePreview.js";

beforeEach(() => { getPreview.mockResolvedValue({ status: "idle", logsTail: [] }); });
afterEach(() => vi.clearAllMocks());

describe("usePreview", () => {
  it("start → running", async () => {
    startPreview.mockResolvedValueOnce({ status: "running", url: "/api/agent/preview/", command: "npm start", logsTail: [] });
    const { result } = renderHook(() => usePreview("r1"));
    await act(async () => { await result.current.start("npm start"); });
    expect(result.current.state.status).toBe("running");
  });

  it("start failure surfaces failed", async () => {
    startPreview.mockRejectedValueOnce({ code: "no_start_command" });
    const { result } = renderHook(() => usePreview("r1"));
    await act(async () => { await result.current.start(); });
    expect(result.current.state.status).toBe("failed");
    expect(result.current.state.error).toBe("no_start_command");
  });

  it("stop → stopped", async () => {
    stopPreview.mockResolvedValueOnce({ status: "stopped" });
    const { result } = renderHook(() => usePreview("r1"));
    await act(async () => { await result.current.stop(); });
    expect(result.current.state.status).toBe("stopped");
  });

  it("refresh bumps the iframe key", async () => {
    const { result } = renderHook(() => usePreview("r1"));
    const before = result.current.iframeKey;
    act(() => { result.current.refresh(); });
    expect(result.current.iframeKey).toBe(before + 1);
  });
});
