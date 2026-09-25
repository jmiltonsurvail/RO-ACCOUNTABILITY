"use server";

import { ActivityType, BlockerReason, Prisma, Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireOrganizationId, requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { blockerFormSchema, clearBlockerSchema } from "@/lib/validation";

import { checkInSchema, readCheckIn } from "@/lib/check-in";

const checkInBlockerReasons: Record<string, BlockerReason> = {
  "None": BlockerReason.OTHER_NOTES_REQUIRED,
  "Waiting on GM/TAC": BlockerReason.WAITING_ON_TSB_OR_TECHNICAL_INFORMATION,
  "Waiting on Parts": BlockerReason.WAITING_ON_SPECIAL_ORDER_OR_SPECIALTY_PART,
  "Waiting on Customer Approval": BlockerReason.WAITING_ON_CUSTOMER_APPROVAL,
  "Waiting on Warranty Approval": BlockerReason.WAITING_ON_EXTENDED_WARRANTY_AUTHORIZATION,
  "Waiting on Technician": BlockerReason.TECH_BEHIND_ON_CURRENT_JOB,
  "Waiting on Bay/Equipment": BlockerReason.OTHER_NOTES_REQUIRED,
  "Other": BlockerReason.OTHER_NOTES_REQUIRED,
};

export type ActionState = {
  error?: string;
  success?: string;
};

const initialState: ActionState = {};

function getBlockerNoteActorLabel(role: Role) {
  if (role === Role.MANAGER) {
    return "Manager";
  }

  return "Dispatcher";
}

function formatBlockerNoteEntry(input: {
  actorRole: Role;
  note: string;
  timestamp: Date;
}) {
  const timestampLabel = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/New_York",
  }).format(input.timestamp);

  return `[${timestampLabel}] ${getBlockerNoteActorLabel(input.actorRole)}: ${input.note.trim()}`;
}

function appendBlockerNote(input: {
  actorRole: Role;
  existingNotes: string | null | undefined;
  newNote: string;
  timestamp: Date;
}) {
  const nextEntry = formatBlockerNoteEntry({
    actorRole: input.actorRole,
    note: input.newNote,
    timestamp: input.timestamp,
  });
  const existingNotes = input.existingNotes?.trim();

  if (!existingNotes) {
    return nextEntry;
  }

  return `${existingNotes}\n\n${nextEntry}`;
}

function parseDateInput(value: string | undefined) {
  if (!value?.trim()) {
    return null;
  }

  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateInputForPromiseRaw(value: string | undefined) {
  return value?.trim() || null;
}

export async function saveBlockerAction(
  previousState: ActionState = initialState,
  formData: FormData,
): Promise<ActionState> {
  void previousState;
  const session = await requireRole([Role.DISPATCHER, Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const parsed = blockerFormSchema.safeParse({
    blockerReason: formData.get("blockerReason"),
    fallbackAsmNumber: formData.get("fallbackAsmNumber"),
    fallbackCustomerName: formData.get("fallbackCustomerName"),
    fallbackModel: formData.get("fallbackModel"),
    fallbackYear: formData.get("fallbackYear"),
    foremanNotes: formData.get("foremanNotes"),
    roNumber: formData.get("roNumber"),
    techPromisedDate: formData.get("techPromisedDate"),
  });

  if (!parsed.success) {
    return { error: "Check the dispatcher form inputs and try again." };
  }

  const techPromisedDate = parseDateInput(parsed.data.techPromisedDate);

  await prisma.$transaction(async (transaction) => {
    let repairOrder = await transaction.repairOrder.findUnique({
      where: {
        organizationId_roNumber: {
          organizationId,
          roNumber: parsed.data.roNumber,
        },
      },
      include: {
        blockerState: true,
        contactState: true,
      },
    });

    if (!repairOrder) {
      if (
        !parsed.data.fallbackAsmNumber ||
        !parsed.data.fallbackCustomerName ||
        !parsed.data.fallbackModel ||
        !parsed.data.fallbackYear
      ) {
        throw new Error("Missing manual-entry fields for a new RO.");
      }

      repairOrder = await transaction.repairOrder.create({
        data: {
          asmNumber: parsed.data.fallbackAsmNumber,
          customerName: parsed.data.fallbackCustomerName,
          isActive: true,
          lastImportBatchId: null,
          mode: "Manual Entry",
          model: parsed.data.fallbackModel,
          phone: null,
          promisedAtNormalized: techPromisedDate,
          promisedRaw: parsed.data.techPromisedDate?.trim() || "Manual Entry",
          organizationId,
          rawSourceData: {
            createdByRole: "DISPATCHER",
            source: "manual-fallback",
          } satisfies Prisma.InputJsonValue,
          roNumber: parsed.data.roNumber,
          tag: null,
          techNumber: null,
          ttRaw: null,
          mtRaw: null,
          email: null,
          year: parsed.data.fallbackYear,
        },
        include: {
          blockerState: true,
          contactState: true,
        },
      });
    }

    const blockerState = repairOrder.blockerState;
    const blockerStartedAt = blockerState?.isBlocked
      ? blockerState.blockerStartedAt
      : new Date();
    const noteTimestamp = new Date();
    const mergedForemanNotes = appendBlockerNote({
      actorRole: session.user.role,
      existingNotes: blockerState?.foremanNotes,
      newNote: parsed.data.foremanNotes,
      timestamp: noteTimestamp,
    });

    await transaction.blockerState.upsert({
      where: { repairOrderId: repairOrder.id },
      update: {
        blockerReason: parsed.data.blockerReason,
        dispatcherUserId: session.user.id,
        foremanNotes: mergedForemanNotes,
        isBlocked: true,
        blockerStartedAt,
        techPromisedDate,
      },
      create: {
        blockerReason: parsed.data.blockerReason,
        dispatcherUserId: session.user.id,
        foremanNotes: mergedForemanNotes,
        isBlocked: true,
        blockerStartedAt,
        repairOrderId: repairOrder.id,
        techPromisedDate,
      },
    });

    if (techPromisedDate) {
      await transaction.repairOrder.update({
        where: { id: repairOrder.id },
        data: {
          promisedAtNormalized: techPromisedDate,
          promisedRaw:
            formatDateInputForPromiseRaw(parsed.data.techPromisedDate) ??
            repairOrder.promisedRaw,
        },
      });
    }

    const resetContact = Boolean(repairOrder.contactState?.contacted);

    await transaction.contactState.upsert({
      where: { repairOrderId: repairOrder.id },
      update: {
        advisorUserId: repairOrder.contactState?.advisorUserId ?? null,
        contacted: false,
        contactedAt: null,
      },
      create: {
        contacted: false,
        contactedAt: null,
        customerNotes: null,
        repairOrderId: repairOrder.id,
      },
    });

    await transaction.activityLog.create({
      data: {
        message: `Blocker set to ${parsed.data.blockerReason}.`,
        metadata: {
          blockerReason: parsed.data.blockerReason,
          appendedForemanNote: parsed.data.foremanNotes,
          techPromisedDate: techPromisedDate?.toISOString() ?? null,
        } satisfies Prisma.InputJsonValue,
        repairOrderId: repairOrder.id,
        type: ActivityType.BLOCKER_UPSERTED,
        userId: session.user.id,
      },
    });

    if (resetContact) {
      await transaction.activityLog.create({
        data: {
          message: "Customer contact reset after blocker update.",
          repairOrderId: repairOrder.id,
          type: ActivityType.CONTACT_RESET,
          userId: session.user.id,
        },
      });
    }
  });

  revalidatePath("/dispatcher");
  revalidatePath("/manager");
  revalidatePath("/manager/reports");

  return { success: `Saved blocker for RO ${parsed.data.roNumber}.` };
}

export async function clearBlockerAction(
  previousState: ActionState = initialState,
  formData: FormData,
): Promise<ActionState> {
  void previousState;
  const session = await requireRole([Role.DISPATCHER, Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const parsed = clearBlockerSchema.safeParse({
    roNumber: formData.get("roNumber"),
  });

  if (!parsed.success) {
    return { error: "Missing RO number." };
  }

  const repairOrder = await prisma.repairOrder.findUnique({
    where: {
      organizationId_roNumber: {
        organizationId,
        roNumber: parsed.data.roNumber,
      },
    },
    include: { blockerState: true },
  });

  if (!repairOrder?.blockerState) {
    return { error: `RO ${parsed.data.roNumber} does not have an active blocker.` };
  }

  await prisma.$transaction(async (transaction) => {
    await transaction.blockerState.update({
      where: { repairOrderId: repairOrder.id },
      data: {
        isBlocked: false,
      },
    });

    await transaction.activityLog.create({
      data: {
        message: "Blocker cleared.",
        repairOrderId: repairOrder.id,
        type: ActivityType.BLOCKER_CLEARED,
        userId: session.user.id,
      },
    });
  });

  revalidatePath("/dispatcher");
  revalidatePath("/manager");
  revalidatePath("/advisor");
  revalidatePath("/manager/reports");

  return { success: `Cleared blocker for RO ${parsed.data.roNumber}.` };
}

export async function saveCheckInAction(formData: FormData): Promise<ActionState> {
  const session = await requireRole([Role.DISPATCHER, Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const parsed = checkInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Complete all four required choices and check the dates and details." };
  const input = parsed.data;
  try {
    const result = await prisma.$transaction(async transaction => {
      const ro = await transaction.repairOrder.findUnique({
        where: { organizationId_roNumber: { organizationId, roNumber: input.roNumber } },
        include: { blockerState: true },
      });
      if (!ro?.isActive) return { error: "This RO is no longer active or available. Refresh the board." };
      const now = new Date();
      const checkIn = { ...input, specificTime: input.nextUpdate === "Specific time" ? input.specificTime : "", savedAt: now.toISOString(), savedBy: session.user.name || session.user.email || "Dispatcher" };
      const blockerReason = checkInBlockerReasons[input.blocker];
      const isBlocked = input.blocker !== "None";
      const techPromisedDate = parseDateInput(input.techPromisedDate);
      const foremanNotes = input.details ? appendBlockerNote({ actorRole: session.user.role, existingNotes: ro.blockerState?.foremanNotes, newNote: input.details, timestamp: now }) : ro.blockerState?.foremanNotes;
      const blockerData = { blockerReason, isBlocked, techPromisedDate, foremanNotes, dispatcherUserId: session.user.id, blockerStartedAt: ro.blockerState?.isBlocked && ro.blockerState.blockerReason === blockerReason ? ro.blockerState.blockerStartedAt : now };
      await transaction.blockerState.upsert({ where: { repairOrderId: ro.id }, create: { ...blockerData, repairOrderId: ro.id }, update: blockerData });
      await transaction.repairOrder.update({ where: { id: ro.id }, data: { latestCheckIn: checkIn, ...(techPromisedDate ? { promisedAtNormalized: techPromisedDate, promisedRaw: input.techPromisedDate } : {}) } });
      await transaction.activityLog.create({ data: { repairOrderId: ro.id, userId: session.user.id, type: ActivityType.CHECK_IN_SAVED, message: `Check-in: ${input.status}. ${input.actionCompleted}. Blocker: ${input.blocker}. Next: ${input.nextStep}.`, metadata: checkIn } });
      return { success: `Saved check-in for RO ${input.roNumber}.` };
    });
    for (const path of ["/dispatcher", "/manager", "/advisor", "/manager/reports"]) revalidatePath(path);
    return result;
  } catch {
    return { error: "The check-in could not be saved. Your entries are still here; please try again." };
  }
}

export async function getCheckInHistoryAction(roNumber: number, cursor: string | null = null) {
  const session = await requireRole([Role.DISPATCHER, Role.MANAGER, Role.ADVISOR, Role.TECH]);
  const organizationId = requireOrganizationId(session);
  if (!Number.isSafeInteger(roNumber) || roNumber <= 0) throw new Error("Invalid RO number");
  const records = await prisma.activityLog.findMany({
    where: { type: ActivityType.CHECK_IN_SAVED, repairOrder: { organizationId, roNumber } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 21,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true, metadata: true },
  });
  const page = records.slice(0, 20);
  return {
    entries: page.flatMap(record => {
      const checkIn = readCheckIn(record.metadata);
      return checkIn ? [{ id: record.id, checkIn }] : [];
    }),
    nextCursor: records.length > 20 ? page[page.length - 1].id : null,
  };
}
