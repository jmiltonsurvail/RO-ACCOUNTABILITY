import { describe, expect, it } from "vitest";
import { checkInSchema, readCheckIn } from "./check-in";
const valid = { roNumber: 123, status: "Repairing", actionCompleted: "Repair performed", blocker: "None", nextStep: "Road test/QC", nextUpdate: "", specificTime: "", details: "", techPromisedDate: "" };
describe("check-in validation", () => {
  it("accepts an unblocked check-in without optional fields", () => {
    expect(checkInSchema.safeParse(valid).success).toBe(true);
  });
  it.each(["status", "actionCompleted", "blocker", "nextStep"])("requires %s and rejects unsupported choices", field => {
    for (const value of ["", "invalid", undefined]) expect(checkInSchema.safeParse({ ...valid, [field]: value }).success).toBe(false);
  });
  it("requires a valid datetime for Specific time", () => {
    for (const specificTime of ["", "invalid"]) expect(checkInSchema.safeParse({ ...valid, nextUpdate: "Specific time", specificTime }).success).toBe(false);
    expect(checkInSchema.safeParse({ ...valid, nextUpdate: "Specific time", specificTime: "2026-09-25T19:00:00Z" }).success).toBe(true);
  });
  it("limits short details", () => expect(checkInSchema.safeParse({ ...valid, details: "a".repeat(301) }).success).toBe(false));
  it("handles legacy ROs without a check-in and validates persisted summaries", () => {
    expect(readCheckIn(null)).toBeNull();
    expect(readCheckIn({ status: "Repairing" })).toBeNull();
    expect(readCheckIn({ ...valid, savedAt: new Date().toISOString(), savedBy: "Dispatcher" })?.blocker).toBe("None");
  });
});
