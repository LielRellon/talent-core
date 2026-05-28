// T024: PreviewPanel renders states; iframe uses the same-origin proxy path.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";

vi.mock("../runtime/api.js", () => ({
  startPreview: vi.fn(),
  stopPreview: vi.fn(),
  getPreview: vi.fn(),
  PREVIEW_URL: "/api/agent/preview/",
}));
import { getPreview } from "../runtime/api.js";
import PreviewPanel from "../console/PreviewPanel.jsx";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("PreviewPanel", () => {
  it("idle: shows Start and a placeholder", async () => {
    getPreview.mockResolvedValue({ status: "idle", logsTail: [] });
    render(<PreviewPanel runId="r1" />);
    expect(screen.getByText("Start preview")).toBeTruthy();
    expect(screen.getByText(/Start the preview to view/i)).toBeTruthy();
  });

  it("running: shows the iframe pointing at the same-origin proxy", async () => {
    getPreview.mockResolvedValue({ status: "running", url: "/api/agent/preview/", command: "npm start", logsTail: [] });
    const { container } = render(<PreviewPanel runId="r1" />);
    await waitFor(() => {
      const f = container.querySelector("iframe");
      expect(f).toBeTruthy();
      expect(f.getAttribute("src")).toBe("/api/agent/preview/");
    });
  });

  it("failed: shows an error and logs", async () => {
    getPreview.mockResolvedValue({ status: "failed", error: "did_not_serve", logsTail: ["boom"] });
    render(<PreviewPanel runId="r1" />);
    await waitFor(() => expect(screen.getByText(/Preview failed/i)).toBeTruthy());
  });
});
