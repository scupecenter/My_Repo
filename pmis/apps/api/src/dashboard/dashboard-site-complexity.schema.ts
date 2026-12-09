import { z } from "zod";

/** PUT /settings/dashboard/site-complexity-weighting body (contract 0.15.4682). The database checks the same rules again. */
export const siteComplexityPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
