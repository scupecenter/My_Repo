import { z } from "zod";

/** PUT /settings/dashboard/registers-open body (contract 0.15.891). The database checks the same rules again (register and field must exist). */
export const registersOpenPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    idle_days: z.number().int().min(1).max(365),
    due_fields: z.record(z.string().min(1).max(40), z.string().min(1).max(40).nullable()),
  })
  .strict();
