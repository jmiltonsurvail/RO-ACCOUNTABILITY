import { z } from "zod";

export const checkInChoices = {
  status: ["Diagnosing", "Repairing", "Testing/QC", "Waiting", "Complete"],
  actionCompleted: ["Diagnostics performed", "Repair performed", "Tests completed", "TAC contacted", "Information sent to TAC", "Parts ordered", "Customer contacted", "Approval requested"],
  blocker: ["None", "Waiting on GM/TAC", "Waiting on Parts", "Waiting on Customer Approval", "Waiting on Warranty Approval", "Waiting on Technician", "Waiting on Bay/Equipment", "Other"],
  nextStep: ["Continue diagnostics", "Perform repair", "Install parts", "Road test/QC", "Contact TAC", "Follow TAC direction", "Contact customer", "Obtain approval", "Other"],
  nextUpdate: ["10 AM", "Noon", "3 PM", "5 PM", "Tomorrow AM", "Specific time"],
} as const;

export const checkInSchema = z.object({
  roNumber: z.coerce.number().int().positive(),
  status: z.enum(checkInChoices.status),
  actionCompleted: z.enum(checkInChoices.actionCompleted),
  blocker: z.enum(checkInChoices.blocker),
  nextStep: z.enum(checkInChoices.nextStep),
  nextUpdate: z.union([z.enum(checkInChoices.nextUpdate), z.literal("")]),
  specificTime: z.string().refine(v => !v || !Number.isNaN(Date.parse(v)), "Invalid update time"),
  details: z.string().trim().max(300),
  techPromisedDate: z.string().refine(v => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), "Invalid promised date"),
}).refine(v => v.nextUpdate !== "Specific time" || Boolean(v.specificTime), { message: "Choose a specific update time", path: ["specificTime"] });

export type CheckIn = z.infer<typeof checkInSchema> & { savedAt: string; savedBy: string };
export function readCheckIn(value: unknown): CheckIn | null {
  const result = checkInSchema.and(z.object({ savedAt: z.string(), savedBy: z.string() })).safeParse(value);
  return result.success ? result.data : null;
}
