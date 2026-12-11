import { z } from "zod";

/** PUT /settings/pmo-type body (PMO-13). The database checks the type again. */
export const pmoTypeSaveSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    type: z.enum(["supportive", "controlling", "directive", "strategic"]),
  })
  .strict();
