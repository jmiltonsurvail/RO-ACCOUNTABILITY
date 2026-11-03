"use server";

import { Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireOrganizationId, requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { GoToSetupError } from "@/lib/goto-advisor-provider";
import { applyAdvisorSetup, checkAdvisorSetup, cleanupAdvisorSetup, disconnectAdvisorSetup, previewAdvisorSetup, setupAssignments, setupRuntime, type SetupSelection } from "@/lib/goto-advisor-setup";

async function context() {
  const session = await requireRole([Role.MANAGER]);
  return { organizationId: requireOrganizationId(session), managerId: session.user.id };
}
async function result<T>(work: () => Promise<T>) {
  try { return { data: await work(), error: null }; }
  catch (error) {
    return { data: null, error: error instanceof GoToSetupError ? error.message : "Unable to complete GoTo setup. Check again; completed changes are preserved in setup history." };
  }
}
const refresh = () => revalidatePath("/manager/settings/integrations/goto-connect");

export async function discoverAdvisorGoToAction() {
  const ctx = await context();
  return result(async () => {
    const runtime = await setupRuntime(ctx);
    const [directory, assignments] = await Promise.all([runtime.provider.directory(), setupAssignments(ctx)]);
    return { ...directory, assignments };
  });
}
export async function previewAdvisorGoToAction(selection: SetupSelection) {
  const ctx = await context();
  return result(() => previewAdvisorSetup(ctx, selection));
}
export async function applyAdvisorGoToAction(id: string) {
  const ctx = await context();
  const response = await result(() => applyAdvisorSetup(ctx, id)); refresh(); return response;
}
export async function checkAdvisorGoToAction(advisorId: string) {
  const ctx = await context();
  return result(() => checkAdvisorSetup(ctx, advisorId));
}
export async function disconnectAdvisorGoToAction(advisorId: string) {
  const ctx = await context();
  const response = await result(() => disconnectAdvisorSetup(ctx, advisorId)); refresh(); return response;
}
export async function cleanupAdvisorGoToAction(id: string) {
  const ctx = await context();
  const response = await result(() => cleanupAdvisorSetup(ctx, id)); refresh(); return response;
}
export async function advisorGoToHistoryAction(advisorId: string) {
  const ctx = await context();
  return result(async () => {
    const advisor = await prisma.user.findFirst({ where: { id: advisorId, organizationId: ctx.organizationId, role: Role.ADVISOR }, select: { id: true } });
    if (!advisor) throw new GoToSetupError("Advisor not found.");
    const where = { advisorId, organizationId: ctx.organizationId };
    const select = { id: true, status: true, progress: true, cleanup: true, updatedAt: true } as const;
    const [recent, pending] = await Promise.all([
      prisma.goToAdvisorSetupOperation.findMany({ where, orderBy: { createdAt: "desc" }, take: 30, select }),
      prisma.goToAdvisorSetupOperation.findMany({ where: { ...where, cleanup: { not: [] } }, orderBy: { createdAt: "desc" }, select }),
    ]);
    const rows = [...new Map([...pending, ...recent].map(row => [row.id, row])).values()];
    return rows.map(row => ({ ...row, updatedAt: row.updatedAt.toISOString(), pendingCleanup: Array.isArray(row.cleanup) && row.cleanup.length > 0, progress: Array.isArray(row.progress) ? row.progress as { at: string; message: string }[] : [] }));
  });
}
