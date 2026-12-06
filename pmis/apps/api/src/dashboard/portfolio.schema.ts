import { z } from "zod";

/** PUT /settings/dashboard/portfolio body (contract 0.15.2003). The database checks the shape again. */
export const portfolioPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
