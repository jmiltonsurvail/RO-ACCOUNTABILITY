import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CallRecordModal, type CallRecordSummary } from "./call-record-modal";

const call: CallRecordSummary = {
  callSessionId: "call-1", callAnsweredAt: null, callEndedAt: null,
  callSummary: "Summary", callState: "ENDED", callerOutcome: null,
  durationSeconds: 60, goToAiSummary: null, goToPrimaryRecordingId: null,
  transcriptStatus: "READY", wasConnected: true,
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("shows the audio player and full transcript returned by the call API", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    audioUrl: "/api/call-sessions/call-1/audio", recordingStatus: "READY",
    callSession: { ...call, id: "call-1", requestedAt: "2026-12-03T14:00:00Z", customerName: "Customer", repairOrderNumber: 123,
      transcriptText: "Customer: Please call me when ready.", transcriptError: null },
  }) }));
  const { container } = render(<CallRecordModal callRecord={call} contactTimestamp="2026-12-03T14:00:00Z" onClose={() => {}} />);
  expect(await screen.findByText("Customer: Please call me when ready.")).toBeTruthy();
  expect(container.querySelector("audio")?.getAttribute("src")).toBe("/api/call-sessions/call-1/audio");
});
