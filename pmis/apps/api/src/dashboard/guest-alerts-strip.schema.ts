import { z } from "zod";

/** PUT /settings/guest-access/alerts-strip body (contract 0.15.1377). The database checks the same rule again. */
export const guestAlertsStripPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
