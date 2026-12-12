import { z } from "zod";

/** PUT /settings/daily-plan/copy-previous body (contract 0.15.1473). The database checks the same rule again. */
export const dailyPlanCopyPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
