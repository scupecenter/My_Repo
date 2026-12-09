import { z } from "zod";

/** PUT /settings/invitation-expiry body (contract 0.15.5155). The database checks the same rule again. */
export const invitationExpiryPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    hours: z.number().int().min(1).max(720),
  })
  .strict();
