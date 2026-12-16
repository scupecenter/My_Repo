import { z } from "zod";

/** PUT /settings/dashboard/site-complexity-weighting body (contract 0.15.4682). The database checks the same rules again. */
export const siteComplexityPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    /** 0.15.9371: the bounds of the derived coefficient; left out keeps the current bound. */
    min_coefficient: z.number().min(0.05).max(1).optional(),
    max_coefficient: z.number().min(1).max(20).optional(),
  })
  .strict();
