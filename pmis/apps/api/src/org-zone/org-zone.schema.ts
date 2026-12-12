import { z } from 'zod';

/** PUT /settings/org-timezone body (contract 0.15.2773). The database checks the name against pg_timezone_names. */
export const orgZonePutSchema = z.object({ reason: z.string().trim().min(3).max(1000), timezone: z.string().trim().min(1).max(64) }).strict();
