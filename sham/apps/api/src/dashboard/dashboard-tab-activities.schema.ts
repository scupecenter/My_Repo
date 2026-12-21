import { z } from "zod";

const codes = z.array(z.string().regex(/^[A-Z][0-9]{1,3}$/)).min(1).max(30);

/** PUT /settings/dashboard/tab-activities body (contract 0.15.1220). The database checks the same rules again. */
export const tabActivitiesPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    cw: codes,
    te: codes,
  })
  .strict();
