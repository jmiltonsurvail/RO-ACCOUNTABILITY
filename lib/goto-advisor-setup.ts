import { createHash, randomBytes } from "node:crypto";
import { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getGoToConnectSettingsWithAccessToken, getGoToNotificationWebhookUrl } from "@/lib/goto-connect";
import { assessGoToSetup, GoToAdvisorProvider, GoToSetupError } from "@/lib/goto-advisor-provider";

export const setupSelectionSchema = z.object({ advisorId: z.string().min(1).max(200), userKey: z.string().min(1).max(200), lineId: z.string().min(1).max(200), numberId: z.string().max(200).nullable() });
export type SetupSelection = z.infer<typeof setupSelectionSchema>;
export type SetupContext = { organizationId: string; managerId: string };
type Subscription = { id: string; channelId: string; ownerPhoneNumber: string; eventTypes: string[] };
type Cleanup = { id: string; number: string; channelId: string };
const events = ["INCOMING_MESSAGE", "OUTGOING_MESSAGE", "DELIVERY_STATUS"];
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const digits = (s: string | null) => s?.replace(/\D/g, "") || "";

export async function setupRuntime(ctx: SetupContext) {
  const settings = await getGoToConnectSettingsWithAccessToken(ctx.organizationId);
  if (!settings.enabled || !settings.accessToken || !settings.accountKey) throw new GoToSetupError("Enable and connect GoTo for this organization first.");
  return { settings, provider: new GoToAdvisorProvider(settings.accessToken, settings.accountKey) };
}
async function advisor(ctx: SetupContext, id: string) {
  const row = await prisma.user.findFirst({ where: { id, organizationId: ctx.organizationId, role: Role.ADVISOR, asmNumber: { not: null } } });
  if (!row) throw new GoToSetupError("Advisor not found in this organization.");
  return row;
}
export async function setupAssignments(ctx: SetupContext) {
  return prisma.user.findMany({ where: { organizationId: ctx.organizationId, role: Role.ADVISOR }, select: { id: true, name: true, email: true, gotoConnectLineId: true, gotoConnectSmsPhoneNumber: true } });
}
async function subscriptions(provider: GoToAdvisorProvider, channelId: string, number: string) {
  const rows = await provider.pages<Subscription>(`/messaging/v1/subscriptions?channelId=${encodeURIComponent(channelId)}&ownerPhoneNumber=${encodeURIComponent(number)}`);
  return rows.filter(s => s.channelId === channelId && s.ownerPhoneNumber === number);
}
async function snapshot(ctx: SetupContext, selection: SetupSelection, runtime: Awaited<ReturnType<typeof setupRuntime>>) {
  const { provider, settings } = runtime;
  const current = await advisor(ctx, selection.advisorId);
  const [users, line, number, assignments] = await Promise.all([
    provider.users(), provider.line(selection.lineId), selection.numberId ? provider.number(selection.numberId) : null, setupAssignments(ctx),
  ]);
  const user = users.find(u => u.key === selection.userKey);
  if (!user) throw new GoToSetupError("Select an active GoTo user from this account.");
  const permissions = number ? await provider.permissions(number.id) : [];
  const assessment = assessGoToSetup(line, number, permissions, user.key);
  for (const other of assignments.filter(a => a.id !== current.id)) {
    if (other.gotoConnectLineId === line.id || (number && digits(other.gotoConnectSmsPhoneNumber) === digits(number.number))) assessment.blockers.push(`This line or SMS number is assigned to ${other.name || other.email}. Disconnect that advisor first.`);
  }
  // Check primary ownership independently from the selected extension.
  const userLines = await provider.pages<{ id: string; primary: boolean }>(`/users/v1/users/${encodeURIComponent(user.key)}/lines`);
  if (assessment.assignPrimary && userLines.some(l => l.primary && l.id !== line.id)) assessment.blockers.push("This GoTo user already has another primary extension. Resolve the assignment in GoTo Admin first.");
  const tracked = number && settings.notificationChannelId ? await subscriptions(provider, settings.notificationChannelId, number.number) : [];
  return {
    accountKey: provider.accountKey, user, line, number, assessment,
    subscription: tracked.find(s => events.every(e => s.eventTypes.includes(e))) || null,
    channelId: settings.notificationChannelId,
    previous: { lineId: current.gotoConnectLineId, extension: current.gotoConnectExtension, userKey: current.gotoConnectUserKey, number: current.gotoConnectSmsPhoneNumber, numberId: current.gotoConnectSmsPhoneNumberId, subscriptionId: current.gotoConnectMessagingSubscriptionId },
  };
}
export type SetupSnapshot = Awaited<ReturnType<typeof snapshot>>;
export type SetupReview = { id: string; snapshot: SetupSnapshot; changes: string[] };

export async function previewAdvisorSetup(ctx: SetupContext, input: SetupSelection): Promise<SetupReview> {
  const selection = setupSelectionSchema.parse(input);
  const state = await snapshot(ctx, selection, await setupRuntime(ctx));
  const changes = [
    `Connect this advisor to ${state.user.name} (${state.user.email}), extension ${state.line.number}.`,
    state.assessment.assignPrimary ? "Assign the unassigned primary extension to this user in GoTo." : "Keep the existing GoTo extension assignment.",
    state.number ? `${state.assessment.grantTexting ? "Grant" : "Keep"} texting permission for ${state.number.number}.` : "Disable SMS for this advisor in this app.",
    state.number ? "Verify incoming-text notifications and create the subscription if missing." : "Remove the previous app-owned text subscription, if present.",
  ];
  const operation = await prisma.goToAdvisorSetupOperation.create({ data: { ...ctx, advisorId: selection.advisorId, accountKey: state.accountKey, selection: json(selection), snapshot: json(state), fingerprint: fingerprint(state) } });
  return { id: operation.id, snapshot: state, changes };
}

async function operationFor(ctx: SetupContext, id: string) {
  const operation = await prisma.goToAdvisorSetupOperation.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!operation) throw new GoToSetupError("Setup review not found.");
  await advisor(ctx, operation.advisorId);
  return operation;
}
async function acquire(ctx: SetupContext, id: string) {
  try {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${ctx.organizationId}, 29102027))`;
      await tx.goToAdvisorSetupOperation.updateMany({ where: { activeOrganization: ctx.organizationId, leaseExpiresAt: { lt: new Date() } }, data: { activeOrganization: null, leaseExpiresAt: null, status: "PARTIAL" } });
      const existing = await tx.goToAdvisorSetupOperation.findFirst({ where: { activeOrganization: ctx.organizationId } });
      if (existing) throw new GoToSetupError("Another GoTo setup is running. Wait for it to finish, then check again.");
      await tx.goToAdvisorSetupOperation.update({ where: { id }, data: { activeOrganization: ctx.organizationId, leaseExpiresAt: new Date(Date.now() + 600_000) } });
    });
  } catch { throw new GoToSetupError("Another GoTo setup is running. Wait for it to finish, then check again."); }
}
async function release(id: string) { await prisma.goToAdvisorSetupOperation.update({ where: { id }, data: { activeOrganization: null, leaseExpiresAt: null } }); }
async function record(id: string, message: string) {
  const op = await prisma.goToAdvisorSetupOperation.findUniqueOrThrow({ where: { id } });
  const progress = Array.isArray(op.progress) ? op.progress : [];
  await prisma.goToAdvisorSetupOperation.update({ where: { id }, data: { progress: json([...progress, { at: new Date().toISOString(), message }]) } });
}

async function ensureChannel(ctx: SetupContext, runtime: Awaited<ReturnType<typeof setupRuntime>>) {
  if (runtime.settings.notificationChannelId) return runtime.settings.notificationChannelId;
  const origin = process.env.NEXTAUTH_URL?.trim();
  if (!origin) throw new GoToSetupError("The app administrator must configure NEXTAUTH_URL before incoming texts can be enabled.");
  const token = runtime.settings.notificationWebhookToken || randomBytes(24).toString("hex");
  // Save the stable callback before calling GoTo so a timeout can be reconciled on retry.
  await prisma.goToConnectSettings.update({ where: { organizationId: ctx.organizationId }, data: { notificationWebhookToken: token } });
  const url = getGoToNotificationWebhookUrl({ origin, webhookToken: token });
  type Channel = { channelId: string; webhookChannelData?: { webhook?: { url?: string } } };
  const list = await runtime.provider.pages<Channel>("/notification-channel/v1/channels");
  const existing = list.find(c => c.webhookChannelData?.webhook?.url === url);
  const channel = existing || await runtime.provider.request<Channel>("/notification-channel/v1/channels/integrations", "POST", { channelType: "Webhook", webhookChannelData: { webhook: { url } }, channelLifetime: 2147483647 });
  if (!channel.channelId) throw new GoToSetupError("GoTo did not return a notification channel. Check again.");
  await prisma.goToConnectSettings.update({ where: { organizationId: ctx.organizationId }, data: { notificationChannelId: channel.channelId } });
  return channel.channelId;
}
async function ensureSubscription(provider: GoToAdvisorProvider, channelId: string, number: string) {
  const existing = (await subscriptions(provider, channelId, number)).find(s => events.every(e => s.eventTypes.includes(e)));
  if (existing) return existing.id;
  try {
    const created = await provider.request<Subscription>("/messaging/v1/subscriptions", "POST", { channelId, ownerPhoneNumber: number, eventTypes: events });
    if (!created.id) throw new GoToSetupError("GoTo did not return a subscription ID. Check again.");
    return created.id;
  } catch (error) {
    // Includes timeouts and 409: never repeat a write before reading provider state.
    const found = (await subscriptions(provider, channelId, number)).find(s => events.every(e => s.eventTypes.includes(e)));
    if (found) return found.id;
    throw error;
  }
}

export async function cleanupAdvisorSetup(ctx: SetupContext, id: string, alreadyLocked = false) {
  const op = await operationFor(ctx, id);
  if (!alreadyLocked) await acquire(ctx, id);
  try {
    const runtime = await setupRuntime(ctx);
    if (runtime.provider.accountKey !== op.accountKey) throw new GoToSetupError("Reconnect the original GoTo account before cleaning up its subscriptions.");
    let cleanup = op.cleanup as unknown as Cleanup[];
    for (const item of cleanup) {
      const inUse = await prisma.user.findFirst({ where: { organizationId: ctx.organizationId, gotoConnectMessagingSubscriptionId: item.id } });
      const owned = !inUse && (await subscriptions(runtime.provider, item.channelId, item.number)).some(s => s.id === item.id);
      if (owned) await runtime.provider.request(`/messaging/v1/subscriptions/${encodeURIComponent(item.id)}`, "DELETE");
      await record(id, `Retired old text subscription for ${item.number}.`);
      cleanup = cleanup.filter(c => c.id !== item.id);
      await prisma.goToAdvisorSetupOperation.update({ where: { id }, data: { cleanup: json(cleanup) } });
    }
    return "Old text subscriptions cleaned up.";
  } finally { if (!alreadyLocked) await release(id); }
}

export async function applyAdvisorSetup(ctx: SetupContext, id: string) {
  const op = await operationFor(ctx, id);
  if (op.status !== "REVIEW" || Date.now() - op.createdAt.getTime() > 15 * 60_000) throw new GoToSetupError("Check again to create a fresh review before applying changes.");
  await acquire(ctx, id);
  try {
    const locked = await operationFor(ctx, id);
    if (locked.status !== "REVIEW") throw new GoToSetupError("This review was already applied. Check again for current status.");
    const runtime = await setupRuntime(ctx);
    const selection = setupSelectionSchema.parse(op.selection);
    const state = await snapshot(ctx, selection, runtime);
    if (fingerprint(state) !== op.fingerprint) throw new GoToSetupError("The GoTo or advisor assignment changed since review. Check again and review the updated changes.");
    if (state.assessment.blockers.length) throw new GoToSetupError(state.assessment.blockers.join(" "));
    await prisma.goToAdvisorSetupOperation.update({ where: { id }, data: { status: "APPLYING" } });
    const { provider } = runtime;
    if (state.assessment.assignPrimary) {
      await record(id, `Requested GoTo primary extension ${state.line.number} assignment to ${state.user.key}.`);
      try { await provider.assign(state.line.id, state.user.key); }
      catch (error) { if ((await provider.line(state.line.id)).assignedPrimaryUserKey !== state.user.key) throw error; }
    }
    if ((await provider.line(state.line.id)).assignedPrimaryUserKey !== state.user.key) throw new GoToSetupError("GoTo has not confirmed the extension assignment. Check again shortly.");
    await record(id, "GoTo calling assignment verified.");
    if (state.number && state.assessment.grantTexting) {
      await record(id, `Requested TEXTING permission for ${state.number.number}.`);
      try { await provider.grantTexting(state.number.id, state.user.key); }
      catch (error) { if (!(await provider.permissions(state.number.id)).some(p => p.userKey === state.user.key && p.permissions.includes("TEXTING"))) throw error; }
    }
    if (state.number && !(await provider.permissions(state.number.id)).some(p => p.userKey === state.user.key && p.permissions.includes("TEXTING"))) throw new GoToSetupError("GoTo has not confirmed texting permission. Check again shortly.");
    await record(id, state.number ? "GoTo texting permission verified." : "SMS disabled in this app; GoTo permissions retained.");
    const channelId = state.number ? await ensureChannel(ctx, runtime) : state.channelId;
    const subscriptionId = state.number && channelId ? await ensureSubscription(provider, channelId, state.number.number) : null;
    if (subscriptionId && state.number && channelId) {
      await record(id, `Verified incoming-text subscription ${subscriptionId}.`);
      if (subscriptionId !== state.previous.subscriptionId) await prisma.goToAdvisorSetupOperation.update({ where: { id }, data: { cleanup: json([{ id: subscriptionId, number: state.number.number, channelId }]) } });
    }
    const cleanup: Cleanup[] = state.previous.subscriptionId && state.previous.subscriptionId !== subscriptionId && state.previous.number && state.channelId ? [{ id: state.previous.subscriptionId, number: state.previous.number, channelId: state.channelId }] : [];
    // Persist cleanup in the same transaction as the mapping; never lose the old ID.
    await prisma.$transaction(async tx => {
      const latest = await tx.goToConnectSettings.findUniqueOrThrow({ where: { organizationId: ctx.organizationId } });
      if (latest.accountKey !== state.accountKey) throw new GoToSetupError("The connected account changed. Check again.");
      const saved = await tx.user.findUniqueOrThrow({ where: { id: selection.advisorId } });
      if (saved.organizationId !== ctx.organizationId || saved.role !== Role.ADVISOR || saved.gotoConnectLineId !== state.previous.lineId || saved.gotoConnectUserKey !== state.previous.userKey || saved.gotoConnectSmsPhoneNumber !== state.previous.number || saved.gotoConnectMessagingSubscriptionId !== state.previous.subscriptionId) throw new GoToSetupError("Advisor setup changed while applying. Check again; completed GoTo changes are preserved.");
      await tx.user.update({ where: { id: selection.advisorId }, data: { gotoConnectLineId: state.line.id, gotoConnectExtension: state.line.number, gotoConnectUserKey: state.user.key, gotoConnectSmsPhoneNumberId: state.number?.id || null, gotoConnectSmsPhoneNumber: state.number?.number || null, gotoConnectMessagingSubscriptionId: subscriptionId, gotoConnectMessagingSubscriptionConfiguredAt: subscriptionId ? new Date() : null } });
      await tx.goToAdvisorSetupOperation.update({ where: { id }, data: { cleanup: json(cleanup), status: "CONFIGURED" } });
    });
    await record(id, "Advisor mapping saved. Live call and text delivery have not been tested.");
    try { await cleanupAdvisorSetup(ctx, id, true); }
    catch { await record(id, "Mapping saved; old subscription cleanup needs a retry."); return "Configuration saved. Old subscription cleanup needs a retry below. Live delivery has not been tested."; }
    return "Configuration saved and verified. Complete the call, text, and inbound-reply test checklist.";
  } catch (error) {
    await record(id, error instanceof Error ? error.message : "Setup failed.");
    await prisma.goToAdvisorSetupOperation.update({ where: { id }, data: { status: "PARTIAL" } });
    throw error;
  } finally { await release(id); }
}

export async function disconnectAdvisorSetup(ctx: SetupContext, advisorId: string) {
  const current = await advisor(ctx, advisorId);
  const runtime = await setupRuntime(ctx);
  const cleanup: Cleanup[] = current.gotoConnectMessagingSubscriptionId && current.gotoConnectSmsPhoneNumber && runtime.settings.notificationChannelId ? [{ id: current.gotoConnectMessagingSubscriptionId, number: current.gotoConnectSmsPhoneNumber, channelId: runtime.settings.notificationChannelId }] : [];
  const op = await prisma.goToAdvisorSetupOperation.create({ data: { ...ctx, advisorId, accountKey: runtime.provider.accountKey, selection: {}, snapshot: {}, fingerprint: "disconnect", status: "DISCONNECTING" } });
  await acquire(ctx, op.id);
  try {
    // Read again under the lease, preventing a stale disconnect from losing a new mapping.
    const latest = await advisor(ctx, advisorId);
    if (latest.updatedAt.getTime() !== current.updatedAt.getTime()) throw new GoToSetupError("Advisor setup changed. Refresh before disconnecting.");
    await prisma.$transaction([
      prisma.user.update({ where: { id: advisorId }, data: { gotoConnectLineId: null, gotoConnectExtension: null, gotoConnectUserKey: null, gotoConnectSmsPhoneNumberId: null, gotoConnectSmsPhoneNumber: null, gotoConnectMessagingSubscriptionId: null, gotoConnectMessagingSubscriptionConfiguredAt: null } }),
      prisma.goToAdvisorSetupOperation.update({ where: { id: op.id }, data: { status: "DISCONNECTED", cleanup: json(cleanup) } }),
    ]);
    await record(op.id, "Disconnected locally. GoTo assignments and permissions retained.");
    try { await cleanupAdvisorSetup(ctx, op.id, true); } catch { return "Disconnected locally. Retry old subscription cleanup below."; }
    return "Disconnected locally. GoTo assignments and permissions were preserved.";
  } finally { await release(op.id); }
}

export async function checkAdvisorSetup(ctx: SetupContext, advisorId: string) {
  const row = await advisor(ctx, advisorId);
  if (!row.gotoConnectUserKey || !row.gotoConnectLineId) return { calls: "Not connected", sms: "Not verified", notifications: "Not verified", detail: "Choose a user and calling line to begin." };
  const runtime = await setupRuntime(ctx);
  let numberId = row.gotoConnectSmsPhoneNumberId;
  if (!numberId && row.gotoConnectSmsPhoneNumber) numberId = (await runtime.provider.directory()).numbers.find(n => digits(n.number) === digits(row.gotoConnectSmsPhoneNumber))?.id || null;
  const state = await snapshot(ctx, { advisorId, userKey: row.gotoConnectUserKey, lineId: row.gotoConnectLineId, numberId }, runtime);
  return {
    calls: state.line.assignedPrimaryUserKey === row.gotoConnectUserKey ? "Assignment verified" : "Action needed",
    sms: !row.gotoConnectSmsPhoneNumber ? "Not enabled" : state.number?.smsEnabled && state.assessment.hasTexting ? "Permission verified" : "Action needed",
    notifications: !row.gotoConnectSmsPhoneNumber ? "Not enabled" : state.subscription ? "Subscription verified" : "Action needed",
    detail: [...state.assessment.blockers, state.number?.campaignStatus ? `SMS registration: ${state.number.campaignStatus}.` : "", "Live call and text delivery have not been tested."].filter(Boolean).join(" "),
  };
}
