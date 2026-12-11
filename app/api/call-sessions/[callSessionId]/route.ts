import { Role, TranscriptProcessingStatus } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { getServerAuthSession, requireOrganizationId } from "@/lib/auth";
import { getCallSessionTextAsset } from "@/lib/call-session-assets";
import { callAssetSelect, parseGoToTranscript, resolveCallAssets } from "@/lib/goto-archive-assets";
import { prisma } from "@/lib/prisma";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ callSessionId: string }> },
) {
  const session = await getServerAuthSession();

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (
    session.user.role !== Role.ADVISOR &&
    session.user.role !== Role.DISPATCHER &&
    session.user.role !== Role.MANAGER
  ) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const organizationId = requireOrganizationId(session);
  const { callSessionId } = await context.params;
  const callSession = await prisma.callSession.findUnique({
    where: {
      id: callSessionId,
    },
    select: {
      ...callAssetSelect,
      asmNumber: true,
      callAnsweredAt: true,
      callDirection: true,
      callSummary: true,
      callState: true,
      callerOutcome: true,
      customerName: true,
      customerPhone: true,
      id: true,
      goToAiSummary: true,
      goToPrimaryRecordingId: true,
      missedInboundCall: true,
      organizationId: true,
      callCreatedAt: true,
      callEndedAt: true,
      processedRecordingObjectKey: true,
      rawRecordingObjectKey: true,
      storageBucket: true,
      repairOrder: {
        select: {
          roNumber: true,
        },
      },
      durationSeconds: true,
      recordingStatus: true,
      transcriptStatus: true,
      transcriptTextObjectKey: true,
      requestedAt: true,
      wasConnected: true,
    },
  });

  if (!callSession || callSession.organizationId !== organizationId) {
    return NextResponse.json({ error: "Call record not found." }, { status: 404 });
  }

  if (
    session.user.role === Role.ADVISOR &&
    callSession.asmNumber !== session.user.asmNumber
  ) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let transcriptText: string | null = null;
  let transcriptError: string | null = null;

  let audioAvailable = false;
  let assetError: string | null = null;
  try {
    const assets = await resolveCallAssets(callSession);
    audioAvailable = Boolean(assets.audioKey);
    if (assets.transcriptKey) {
      try {
        const raw = await getCallSessionTextAsset({
          objectKey: assets.transcriptKey,
          organizationId: callSession.organizationId,
          storageBucket: assets.transcriptBucket,
        });
        transcriptText = assets.transcriptFormat === "goto-json" ? parseGoToTranscript(raw) : raw;
      } catch {
        transcriptError = "Unable to load the transcript from recording storage.";
      }
    }
  } catch {
    assetError = "Unable to check recording storage. Ask your manager to verify the organization's bucket access.";
  }

  return NextResponse.json({
    assetError,
    recordingStatus: audioAvailable ? "READY" : callSession.recordingStatus,
    audioUrl:
      audioAvailable
        ? `/api/call-sessions/${callSession.id}/audio`
        : null,
    callSession: {
      callSummary: callSession.callSummary,
      callAnsweredAt: callSession.callAnsweredAt?.toISOString() ?? null,
      callDirection: callSession.callDirection,
      callState: callSession.callState,
      callerOutcome: callSession.callerOutcome,
      customerName: callSession.customerName,
      customerPhone: callSession.customerPhone,
      durationSeconds: callSession.durationSeconds,
      goToAiSummary: callSession.goToAiSummary,
      goToPrimaryRecordingId: callSession.goToPrimaryRecordingId,
      id: callSession.id,
      callCreatedAt: callSession.callCreatedAt?.toISOString() ?? null,
      callEndedAt: callSession.callEndedAt?.toISOString() ?? null,
      missedInboundCall: callSession.missedInboundCall,
      repairOrderNumber: callSession.repairOrder.roNumber,
      requestedAt: callSession.requestedAt.toISOString(),
      transcriptError,
      transcriptStatus: transcriptText !== null ? TranscriptProcessingStatus.READY : callSession.transcriptStatus,
      transcriptText,
      wasConnected: callSession.wasConnected,
    },
  });
}
