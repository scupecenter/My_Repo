import { z } from 'zod';

/** GET /settings/automation-health query (contract 0.15.1043): examples per kind, 1 to 50. */
export const automationHealthQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(50).optional() }).strict();
