// @vitest-environment node
// Run only against a disposable, migrated local database using GOTO_TEST_DATABASE_URL.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { applyAdvisorSetup, checkAdvisorSetup, cleanupAdvisorSetup, disconnectAdvisorSetup, previewAdvisorSetup } from "./goto-advisor-setup";
vi.mock("@/lib/prisma", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const url = process.env.GOTO_TEST_DATABASE_URL;
  if (url && (!new URL(url).pathname.startsWith("/codex_goto_") || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))) throw new Error("Use a disposable local codex_goto_ database.");
  return { prisma: new PrismaClient({ datasources: { db: { url: url || "postgresql://localhost/codex_goto_disabled" } } }) };
});

describe.skipIf(!process.env.GOTO_TEST_DATABASE_URL)("advisor setup with PostgreSQL and simulated GoTo", () => {
  let ctx: { organizationId: string; managerId: string };
  let advisorId: string;
  let primary: string | undefined;
  let texting: boolean;
  let failGrant: boolean;
  let failDelete: boolean;
  let timeoutAssignment: boolean;
  let subs: { id: string; channelId: string; ownerPhoneNumber: string; eventTypes: string[] }[];
  let writes: string[];
  const number = { id: "number", accountKey: "account", number: "+15555550100", name: "SMS", status: "ACTIVE", smsEnabled: true, campaignStatus: "REGISTERED" };
  const selection = () => ({ advisorId, userKey: "user", lineId: "line", numberId: "number" });
  beforeEach(async () => {
    const id = randomUUID(); ctx = { organizationId: id, managerId: "manager" }; primary = undefined; texting = false; failGrant = false; failDelete = false; timeoutAssignment = false; subs = []; writes = [];
    await prisma.organization.create({ data: { id, name: "Test", slug: `test-${id}` } });
    const advisor = await prisma.user.create({ data: { organizationId: id, email: `${id}@example.test`, name: "Alex", role: "ADVISOR", asmNumber: 1, passwordHash: "unused" } }); advisorId = advisor.id;
    await prisma.goToConnectSettings.create({ data: { organizationId: id, accountKey: "account", enabled: true, accessToken: "test-token", notificationChannelId: "channel" } });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, options) => {
      const url = new URL(String(input)); const method = options?.method || "GET";
      const reply = (data: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status });
      if (method !== "GET") writes.push(`${method} ${url.pathname}`);
      if (url.pathname === "/users/v1/users") return reply({ items: [{ userKey: "user", lines: [] }] });
      if (url.pathname === "/admin/rest/v1/accounts/account/users") return reply({ results: [{ key: "user", email: "alex@example.test", firstName: "Alex", status: "ACTIVE" }], total: 1 });
      if (url.pathname === "/users/v1/users/user/lines") return reply({ items: primary === "user" ? [{ id: "line", primary: true }] : [] });
      if (url.pathname === "/voice-admin/v1/extensions/line") {
        if (method === "PATCH") { primary = "user"; if (timeoutAssignment) throw new Error("network timeout after successful mutation"); return reply(null, 204); }
        return reply({ id: "line", accountKey: "account", type: "DIRECT_EXTENSION", number: "0012", name: "Desk", ...(primary ? { assignedPrimaryUserKey: primary } : {}) });
      }
      if (url.pathname === "/voice-admin/v1/phone-numbers/number") return reply(number);
      if (url.pathname === "/voice-admin/v1/phone-numbers/number/permissions") {
        if (method === "POST") { if (failGrant) return reply({ errorCode: "AUTHZ_INSUFFICIENT_SCOPE" }, 403); texting = true; return reply(null, 204); }
        return reply({ items: texting ? [{ userKey: "user", permissions: ["TEXTING"] }] : [] });
      }
      if (url.pathname === "/messaging/v1/subscriptions") {
        if (method === "POST") { const body = JSON.parse(String(options?.body)); const sub = { id: "new-subscription", ...body }; subs.push(sub); return reply(sub, 201); }
        return reply({ items: subs.filter(s => s.ownerPhoneNumber === url.searchParams.get("ownerPhoneNumber") && s.channelId === url.searchParams.get("channelId")) });
      }
      if (url.pathname.startsWith("/messaging/v1/subscriptions/") && method === "DELETE") { if (failDelete) return reply({}, 500); subs = subs.filter(s => s.id !== url.pathname.split("/").pop()); return reply(null, 204); }
      throw new Error(`Unexpected provider request: ${method} ${url.pathname}`);
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.goToAdvisorSetupOperation.deleteMany({ where: { organizationId: ctx.organizationId } });
    await prisma.user.deleteMany({ where: { organizationId: ctx.organizationId } });
    await prisma.organization.delete({ where: { id: ctx.organizationId } });
  });
  afterAll(async () => { await prisma.$disconnect(); });
  it("reviews without mutations, applies verified assignments, and checks incoming notifications", async () => {
    const review = await previewAdvisorSetup(ctx, selection()); expect(writes).toEqual([]);
    await applyAdvisorSetup(ctx, review.id);
    expect(await prisma.user.findUnique({ where: { id: advisorId } })).toMatchObject({ gotoConnectExtension: "0012", gotoConnectUserKey: "user", gotoConnectSmsPhoneNumberId: "number", gotoConnectMessagingSubscriptionId: "new-subscription" });
    expect(await checkAdvisorSetup(ctx, advisorId)).toMatchObject({ calls: "Assignment verified", sms: "Permission verified", notifications: "Subscription verified" });
    expect(writes).toHaveLength(3);
  });
  it("rejects stale reviews before any external write", async () => {
    const review = await previewAdvisorSetup(ctx, selection()); primary = "other";
    await expect(applyAdvisorSetup(ctx, review.id)).rejects.toThrow("changed since review"); expect(writes).toEqual([]);
  });
  it("rejects cross-organization advisor IDs", async () => {
    await expect(previewAdvisorSetup(ctx, { ...selection(), advisorId: "foreign" })).rejects.toThrow("not found"); expect(writes).toEqual([]);
  });
  it("recovers after partial success without repeating the primary assignment", async () => {
    const review = await previewAdvisorSetup(ctx, selection()); failGrant = true;
    await expect(applyAdvisorSetup(ctx, review.id)).rejects.toThrow("Reconnect");
    expect((await prisma.goToAdvisorSetupOperation.findUniqueOrThrow({ where: { id: review.id } })).status).toBe("PARTIAL");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: advisorId } })).gotoConnectLineId).toBeNull();
    failGrant = false; const retry = await previewAdvisorSetup(ctx, selection()); await applyAdvisorSetup(ctx, retry.id);
    expect(writes.filter(w => w.startsWith("PATCH"))).toHaveLength(1);
  });
  it("reconciles a successful assignment after a timeout", async () => {
    timeoutAssignment = true; const review = await previewAdvisorSetup(ctx, selection()); await applyAdvisorSetup(ctx, review.id);
    expect(writes.filter(w => w.startsWith("PATCH"))).toHaveLength(1);
  });
  it("creates the new subscription before retiring the old and persists failed cleanup", async () => {
    subs.push({ id: "old-subscription", channelId: "channel", ownerPhoneNumber: "+15555550999", eventTypes: ["INCOMING_MESSAGE"] });
    await prisma.user.update({ where: { id: advisorId }, data: { gotoConnectSmsPhoneNumber: "+15555550999", gotoConnectMessagingSubscriptionId: "old-subscription" } });
    const review = await previewAdvisorSetup(ctx, selection()); failDelete = true;
    expect(await applyAdvisorSetup(ctx, review.id)).toContain("cleanup needs a retry");
    expect(writes.findIndex(w => w === "POST /messaging/v1/subscriptions")).toBeLessThan(writes.findIndex(w => w.startsWith("DELETE")));
    expect((await prisma.goToAdvisorSetupOperation.findUniqueOrThrow({ where: { id: review.id } })).cleanup).toHaveLength(1);
    failDelete = false; await cleanupAdvisorSetup(ctx, review.id); expect(subs.map(s => s.id)).toEqual(["new-subscription"]);
  });
  it("disconnects locally without removing GoTo permissions or primary assignment", async () => {
    const review = await previewAdvisorSetup(ctx, selection()); await applyAdvisorSetup(ctx, review.id); writes = [];
    await disconnectAdvisorSetup(ctx, advisorId);
    expect(primary).toBe("user"); expect(texting).toBe(true); expect(writes).toEqual(["DELETE /messaging/v1/subscriptions/new-subscription"]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: advisorId } })).gotoConnectUserKey).toBeNull();
  });
  it("serializes simultaneous duplicate line assignments even outside the setup service", async () => {
    const other = await prisma.user.create({ data: { organizationId: ctx.organizationId, email: `${randomUUID()}@example.test`, role: "ADVISOR", asmNumber: 2, passwordHash: "unused" } });
    const outcomes = await Promise.allSettled([advisorId, other.id].map(id => prisma.user.update({ where: { id }, data: { gotoConnectLineId: "same-line" } })));
    expect(outcomes.filter(o => o.status === "fulfilled")).toHaveLength(1);
  });
  it("blocks normalized duplicate SMS numbers", async () => {
    await prisma.user.update({ where: { id: advisorId }, data: { gotoConnectSmsPhoneNumber: "+15555550100" } });
    await expect(prisma.user.create({ data: { organizationId: ctx.organizationId, email: `${randomUUID()}@example.test`, role: "ADVISOR", asmNumber: 2, passwordHash: "unused", gotoConnectSmsPhoneNumber: "+1 (555) 555-0100" } })).rejects.toThrow();
  });
});
