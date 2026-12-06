import { z } from "zod";

/** PUT /settings/training-assignment body (contract 0.15.2001). The database checks the same rules again. */
export const trainingAssignmentPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    warn: z.boolean(),
    block: z.boolean(),
    required_types: z.array(z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/)).max(20),
  })
  .strict();
