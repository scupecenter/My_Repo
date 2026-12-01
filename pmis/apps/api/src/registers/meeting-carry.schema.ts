import { z } from "zod";

/** PUT /meeting-carry-over body (contract 0.15.1487). The database checks the same rule again. */
export const meetingCarryPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
