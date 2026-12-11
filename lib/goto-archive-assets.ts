import { HeadObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getRecordingStorageSettings } from "@/lib/recording-storage-settings";
import { getRecordingS3Client } from "@/lib/recording-s3-client";

export const callAssetSelect = {
  callCreatedAt: true, callEndedAt: true, requestedAt: true,
  conversationSpaceId: true, goToCallSessionId: true, goToInitiatorId: true,
  goToPrimaryRecordingId: true, goToRecordingIds: true,
  recordingStatus: true, rawRecordingObjectKey: true,
  transcriptStatus: true, transcriptTextObjectKey: true,
} as const;

type ArchiveCall = {
  organizationId: string;
  storageBucket: string | null;
  callCreatedAt: Date | null;
  callEndedAt: Date | null;
  requestedAt: Date;
  conversationSpaceId: string | null;
  goToCallSessionId: string | null;
  goToInitiatorId: string | null;
  goToPrimaryRecordingId: string | null;
  goToRecordingIds: unknown;
  recordingStatus: string;
  rawRecordingObjectKey: string | null;
  transcriptStatus: string;
  transcriptTextObjectKey: string | null;
};

export function getArchiveDates(call: Pick<ArchiveCall, "callCreatedAt" | "callEndedAt" | "requestedAt">) {
  const dates = new Set<string>();
  // S3 folders use UTC. Include adjacent dates for calls that cross midnight.
  for (const date of [call.callCreatedAt ?? call.requestedAt, call.callEndedAt]) {
    if (!date) continue;
    for (const offset of [-1, 0, 1]) {
      dates.add(new Date(date.getTime() + offset * 86400000).toISOString().slice(0, 10).replaceAll("-", "/"));
    }
  }
  return [...dates];
}

export function getArchiveIdentifiers(call: Pick<ArchiveCall, "goToPrimaryRecordingId" | "goToRecordingIds" | "conversationSpaceId" | "goToCallSessionId" | "goToInitiatorId">) {
  return [...new Set([
    call.goToPrimaryRecordingId,
    ...(Array.isArray(call.goToRecordingIds) ? call.goToRecordingIds : []),
    call.conversationSpaceId, call.goToCallSessionId, call.goToInitiatorId,
  ].filter((id): id is string => typeof id === "string" && Boolean(id.trim())).map(id => id.trim()))];
}

export function matchArchiveKey(keys: string[], identifiers: string[], kind: "audio" | "transcript") {
  for (const id of identifiers) {
    const matches = keys.filter(key => {
      const name = key.split("/").at(-1) ?? "";
      return kind === "audio"
        ? name.endsWith(`~call~${id}.mp3`)
        : name.endsWith(`~${id}.json`) && !name.includes("~call~");
    });
    // Do not guess when multiple files match the same identifier.
    if (matches.length === 1) return matches[0];
  }
  return null;
}

export async function resolveCallAssets(call: ArchiveCall) {
  const settings = await getRecordingStorageSettings(call.organizationId);
  // Archive discovery is restricted to the authenticated call's organization's bucket.
  const bucket = settings.s3Bucket;
  if (!bucket || !settings.awsRegion) throw new Error("Recording storage is not configured for this organization.");
  const s3 = await getRecordingS3Client(settings.awsRegion);
  const storedBucket = call.storageBucket || bucket;
  const exists = async (key: string | null) => {
    if (!key) return false;
    try {
      await s3.send(new HeadObjectCommand({ Bucket: storedBucket, Key: key }), { abortSignal: AbortSignal.timeout(10000) });
      return true;
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false;
      throw error;
    }
  };
  const [hasAudio, hasTranscript] = await Promise.all([
    call.recordingStatus === "READY" ? exists(call.rawRecordingObjectKey) : false,
    call.transcriptStatus === "READY" ? exists(call.transcriptTextObjectKey) : false,
  ]);
  let audioKey = hasAudio ? call.rawRecordingObjectKey : null;
  let transcriptKey = hasTranscript ? call.transcriptTextObjectKey : null;
  const identifiers = getArchiveIdentifiers(call);
  if ((!audioKey || !transcriptKey) && identifiers.length) {
    const keys: string[] = [];
    for (const day of getArchiveDates(call)) {
      for (const prefix of [!audioKey ? `archive/${day}/` : null, !transcriptKey ? `${day}/` : null]) {
        if (!prefix) continue;
        let token: string | undefined;
        do {
          const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }), { abortSignal: AbortSignal.timeout(10000) });
          keys.push(...(page.Contents ?? []).flatMap(item => item.Key ? [item.Key] : []));
          token = page.NextContinuationToken;
        } while (token);
      }
    }
    audioKey ??= matchArchiveKey(keys.filter(key => key.startsWith("archive/")), identifiers, "audio");
    transcriptKey ??= matchArchiveKey(keys.filter(key => !key.startsWith("archive/")), identifiers, "transcript");
  }
  return {
    audioKey,
    audioBucket: hasAudio ? storedBucket : bucket,
    transcriptKey,
    transcriptBucket: hasTranscript ? storedBucket : bucket,
    transcriptFormat: hasTranscript ? "text" as const : "goto-json" as const,
  };
}

export function parseGoToTranscript(raw: string) {
  const payload = JSON.parse(raw) as { results?: Array<{ transcript?: string; final?: boolean; startTimeMs?: number; channel?: number }> };
  if (!Array.isArray(payload.results)) throw new Error("Unrecognized GoTo transcript format.");
  return payload.results
    .filter(item => item.final !== false && typeof item.transcript === "string" && item.transcript.trim())
    .sort((a, b) => (a.startTimeMs ?? 0) - (b.startTimeMs ?? 0))
    .map(item => `${typeof item.channel === "number" ? `Channel ${item.channel}: ` : ""}${item.transcript!.trim()}`)
    .join("\n\n");
}
