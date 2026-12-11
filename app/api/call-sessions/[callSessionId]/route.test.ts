import { beforeEach, expect, it, vi } from "vitest";
import { type NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), find: vi.fn(), resolve: vi.fn(), text: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getServerAuthSession: mocks.auth, requireOrganizationId: () => "org-a" }));
vi.mock("@/lib/prisma", () => ({ prisma: { callSession: { findUnique: mocks.find } } }));
vi.mock("@/lib/goto-archive-assets", async importOriginal => ({ ...await importOriginal<object>(), resolveCallAssets: mocks.resolve }));
vi.mock("@/lib/call-session-assets", () => ({ getCallSessionTextAsset: mocks.text }));
import { GET } from "./route";
const context = { params: Promise.resolve({ callSessionId: "call-1" }) };
const request = {} as NextRequest;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { role: "MANAGER" } });
  mocks.find.mockResolvedValue({ id: "call-1", organizationId: "org-a", asmNumber: 1, requestedAt: new Date("2026-12-03T12:00:00Z"), repairOrder: { roNumber: 123 }, transcriptStatus: "PENDING", recordingStatus: "PENDING" });
});
it("does not access storage without authentication", async () => {
  mocks.auth.mockResolvedValue(null);
  expect((await GET(request, context)).status).toBe(401);
  expect(mocks.resolve).not.toHaveBeenCalled();
});
it("does not access another organization's call assets", async () => {
  mocks.find.mockResolvedValue({ organizationId: "org-b" });
  expect((await GET(request, context)).status).toBe(404);
  expect(mocks.resolve).not.toHaveBeenCalled();
});
it("does not allow an advisor to access another advisor's assets", async () => {
  mocks.auth.mockResolvedValue({ user: { role: "ADVISOR", asmNumber: 2 } });
  expect((await GET(request, context)).status).toBe(403);
  expect(mocks.resolve).not.toHaveBeenCalled();
});
it("returns existing archive audio and JSON transcript for a pending call", async () => {
  mocks.resolve.mockResolvedValue({ audioKey: "archive/audio.mp3", transcriptKey: "date/transcript.json", transcriptBucket: "org-a-bucket", transcriptFormat: "goto-json" });
  mocks.text.mockResolvedValue(JSON.stringify({ results: [{ transcript: "The vehicle is ready.", final: true, channel: 0 }] }));
  const response = await GET(request, context);
  const payload = await response.json();
  expect(payload.audioUrl).toBe("/api/call-sessions/call-1/audio");
  expect(payload.callSession.transcriptStatus).toBe("READY");
  expect(payload.callSession.transcriptText).toBe("Channel 0: The vehicle is ready.");
});
it("exposes a readable storage failure without leaking AWS errors", async () => {
  mocks.resolve.mockRejectedValue(new Error("secret infrastructure details"));
  const payload = await (await GET(request, context)).json();
  expect(payload.assetError).toContain("Unable to check recording storage");
  expect(JSON.stringify(payload)).not.toContain("secret infrastructure details");
});
