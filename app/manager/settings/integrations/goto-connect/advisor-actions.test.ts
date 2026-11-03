// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ role: vi.fn(), org: vi.fn(), preview: vi.fn(), runtime: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: mock.role, requireOrganizationId: mock.org }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/goto-advisor-setup", () => ({ previewAdvisorSetup: mock.preview, setupRuntime: mock.runtime, setupAssignments: vi.fn(), applyAdvisorSetup: vi.fn(), checkAdvisorSetup: vi.fn(), cleanupAdvisorSetup: vi.fn(), disconnectAdvisorSetup: vi.fn() }));
import { previewAdvisorGoToAction, discoverAdvisorGoToAction } from "./advisor-actions";
beforeEach(() => vi.resetAllMocks());
it("requires the manager role before any provider or database work", async () => {
  mock.role.mockRejectedValue(new Error("Forbidden"));
  await expect(discoverAdvisorGoToAction()).rejects.toThrow("Forbidden");
  expect(mock.role).toHaveBeenCalledWith(["MANAGER"]); expect(mock.runtime).not.toHaveBeenCalled();
});
it("takes organization and manager identity only from the authenticated session", async () => {
  mock.role.mockResolvedValue({ user: { id: "manager" } }); mock.org.mockReturnValue("org"); mock.preview.mockResolvedValue({ id: "review" });
  const selection = { advisorId: "advisor", userKey: "user", lineId: "line", numberId: null };
  await previewAdvisorGoToAction(selection);
  expect(mock.preview).toHaveBeenCalledWith({ organizationId: "org", managerId: "manager" }, selection);
});
