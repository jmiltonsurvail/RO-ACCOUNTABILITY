import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ContactHistoryList } from "./contact-history-list";
import { formatDateTime } from "@/lib/utils";

vi.mock("@/components/call-record-modal", () => ({
  CallRecordModal: ({ callRecord }: { callRecord: { callSessionId: string } }) => <div>Opened {callRecord.callSessionId}</div>,
}));
afterEach(cleanup);
it("opens a missed call without a contact record and shows its actual start time", () => {
  const started = "2026-12-03T14:20:00Z";
  render(<ContactHistoryList entries={[]} calls={[{
    callSessionId: "missed-1", callCreatedAt: started, requestedAt: "2026-12-03T15:00:00Z",
    callAnsweredAt: null, callEndedAt: "2026-12-03T14:20:30Z", callDirection: "INBOUND",
    missedInboundCall: true, callSummary: "Customer called", callState: "ENDED", callerOutcome: null,
    durationSeconds: 30, goToAiSummary: null, goToPrimaryRecordingId: null, transcriptStatus: "PENDING", wasConnected: false,
  }]} />);
  expect(screen.getByText("Missed Inbound")).toBeTruthy();
  expect(screen.getByText(formatDateTime(started))).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "View details, recording & transcript" }));
  expect(screen.getByText("Opened missed-1")).toBeTruthy();
});
