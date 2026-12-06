import { z } from 'zod';

/** PUT /settings/time-zone body (contract 0.15.4873). The database checks the name against its own list of zones again. */
export const orgTimeZonePutSchema = z.object({ reason: z.string().trim().min(3).max(1000), time_zone: z.string().trim().min(1).max(64) }).strict();
