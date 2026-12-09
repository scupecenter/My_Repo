import { z } from "zod";

/** PUT /settings/paste-limit body (contract 0.15.1721). The database checks the same rule again. */
export const pasteLimitPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    max_cells: z.number().int().min(50).max(5000),
  })
  .strict();
