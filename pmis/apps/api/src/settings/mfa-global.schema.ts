import { z } from "zod";

/** PUT /settings/security-mfa body (contract 0.15.9633). The database checks the right, the reason, the step-up and the version again. */
export const mfaGlobalPutSchema = z
  .object({
    enabled: z.boolean(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

/** DELETE /settings/security-mfa query (contract 0.15.9633): deleting the setting needs a reason; the database checks the right, the step-up and the version again. */
export const mfaGlobalDeleteSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();
