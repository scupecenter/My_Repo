import { z } from 'zod';

/** PUT /settings/meeting-carry-over body (contract 0.15.6021). */
export const meetingCarryPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
