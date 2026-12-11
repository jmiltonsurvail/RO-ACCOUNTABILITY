import { beforeEach, describe, expect, it, vi } from "vitest";
const { send, settings } = vi.hoisted(() => ({ send: vi.fn(), settings: vi.fn() }));
vi.mock("@/lib/recording-s3-client", () => ({ getRecordingS3Client: async () => ({ send }) }));
vi.mock("@/lib/recording-storage-settings", () => ({ getRecordingStorageSettings: settings }));
import { getArchiveDates, matchArchiveKey, parseGoToTranscript, resolveCallAssets } from "./goto-archive-assets";
const call = {
  organizationId: "org-a", storageBucket: null, requestedAt: new Date("2026-12-03T00:01:00Z"),
  callCreatedAt: new Date("2026-12-02T23:59:00Z"), callEndedAt: new Date("2026-12-03T00:02:00Z"),
  conversationSpaceId: "conversation", goToCallSessionId: null, goToInitiatorId: null,
  goToPrimaryRecordingId: "recording-id", goToRecordingIds: ["recording-id"],
  recordingStatus: "PENDING", rawRecordingObjectKey: "reserved.wav",
  transcriptStatus: "PENDING", transcriptTextObjectKey: "reserved.txt",
};
beforeEach(() => { send.mockReset(); settings.mockResolvedValue({ awsRegion: "us-east-1", s3Bucket: "org-a-bucket" }); });
describe("GoTo archive retrieval", () => {
  it("uses UTC dates on both sides of midnight", () => {
    expect(getArchiveDates(call)).toEqual(["2026/12/01", "2026/12/02", "2026/12/03", "2026/12/04"]);
  });
  it("matches exact identifiers, not substrings, and rejects ambiguous files", () => {
    const key = "archive/2026/12/03/time~call~recording-id.mp3";
    expect(matchArchiveKey([key], ["id"], "audio")).toBeNull();
    expect(matchArchiveKey([key], ["recording-id"], "audio")).toBe(key);
    expect(matchArchiveKey([key, key.replace("time", "other")], ["recording-id"], "audio")).toBeNull();
    expect(matchArchiveKey(["processed/inbound/time~call~recording-id.json"], ["recording-id"], "transcript")).toBeNull();
  });
  it("paginates the org bucket and retrieves pending call assets without using reserved paths", async () => {
    const audio = "archive/2026/12/02/time~call~recording-id.mp3";
    const transcript = "2026/12/03/later~recording-id.json";
    send.mockImplementation(async command => {
      expect(command.input.Bucket).toBe("org-a-bucket");
      if (command.input.Prefix === "archive/2026/12/02/") {
        return command.input.ContinuationToken ? { Contents: [{ Key: audio }] } : { Contents: [], NextContinuationToken: "page-2" };
      }
      return { Contents: command.input.Prefix === "2026/12/03/" ? [{ Key: transcript }] : [] };
    });
    expect(await resolveCallAssets(call)).toMatchObject({ audioKey: audio, transcriptKey: transcript, transcriptFormat: "goto-json", audioBucket: "org-a-bucket" });
    expect(send.mock.calls.every(([command]) => !command.input.Key)).toBe(true);
  });
  it("falls back to archive discovery when a received source has moved", async () => {
    send.mockImplementation(async command => {
      if (command.input.Key) throw { $metadata: { httpStatusCode: 404 } };
      return { Contents: command.input.Prefix === "archive/2026/12/02/" ? [{ Key: "archive/2026/12/02/time~call~recording-id.mp3" }] : [] };
    });
    expect((await resolveCallAssets({ ...call, recordingStatus: "READY" })).audioKey).toContain("archive/");
  });
  it("reports access errors instead of pretending assets are absent", async () => {
    send.mockRejectedValue(new Error("AccessDenied"));
    await expect(resolveCallAssets(call)).rejects.toThrow("AccessDenied");
  });
  it("keeps existing ready text transcripts and raw audio working", async () => {
    send.mockResolvedValue({});
    expect(await resolveCallAssets({ ...call, recordingStatus: "READY", transcriptStatus: "READY" })).toMatchObject({ audioKey: "reserved.wav", transcriptKey: "reserved.txt", transcriptFormat: "text" });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("formats final GoTo segments in order, preserving channels without guessing speaker roles", () => {
    expect(parseGoToTranscript(JSON.stringify({ results: [
      { transcript: "Second", channel: 1, startTimeMs: 3000, final: true },
      { transcript: "Draft", final: false },
      { transcript: " First ", channel: 0, startTimeMs: 1000, final: true },
    ] }))).toBe("Channel 0: First\n\nChannel 1: Second");
    expect(() => parseGoToTranscript('{"raw_filename":"audio.mp3"}')).toThrow("Unrecognized");
  });
});
