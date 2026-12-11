// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ role: vi.fn(), org: vi.fn(), find: vi.fn(), upsert: vi.fn(), log: vi.fn(), transaction: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: mock.role, requireOrganizationId: mock.org }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { repairOrder: { findUnique: mock.find }, $transaction: mock.transaction } }));
import { updateRentalCarAction } from "./actions";

beforeEach(() => {
  vi.resetAllMocks();
  mock.role.mockResolvedValue({ user: { id: "advisor", role: "ADVISOR", asmNumber: "12" } });
  mock.org.mockReturnValue("org");
  mock.find.mockResolvedValue({ id: "ro", asmNumber: "12" });
  mock.transaction.mockImplementation((fn) => fn({ contactState: { upsert: mock.upsert }, activityLog: { create: mock.log } }));
});
function form(value = "true") {
  const data = new FormData();
  data.set("roNumber", "123");
  data.set("hasRentalCar", value);
  return data;
}
it("lets assigned advisors add a rental without changing contact fields", async () => {
  expect(await updateRentalCarAction({}, form())).toMatchObject({ saved: true });
  expect(mock.role).toHaveBeenCalledWith(["ADVISOR", "MANAGER"]);
  expect(mock.find).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId_roNumber: { organizationId: "org", roNumber: 123 } } }));
  expect(mock.upsert).toHaveBeenCalledWith({ where: { repairOrderId: "ro" }, update: { hasRentalCar: true }, create: { repairOrderId: "ro", hasRentalCar: true } });
  expect(mock.log).toHaveBeenCalledOnce();
});
it("rejects another advisor's RO", async () => {
  mock.find.mockResolvedValue({ id: "ro", asmNumber: "other" });
  expect(await updateRentalCarAction({}, form())).toMatchObject({ saved: false });
  expect(mock.transaction).not.toHaveBeenCalled();
});
it("lets managers remove a rental regardless of assignment", async () => {
  mock.role.mockResolvedValue({ user: { id: "manager", role: "MANAGER" } });
  expect(await updateRentalCarAction({}, form("false"))).toMatchObject({ saved: true });
  expect(mock.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { hasRentalCar: false } }));
});
it("rejects malformed status and missing ROs", async () => {
  expect(await updateRentalCarAction({}, form("invalid"))).toMatchObject({ saved: false });
  expect(mock.find).not.toHaveBeenCalled();
  mock.find.mockResolvedValue(null);
  expect(await updateRentalCarAction({}, form())).toMatchObject({ saved: false });
  expect(mock.transaction).not.toHaveBeenCalled();
});
