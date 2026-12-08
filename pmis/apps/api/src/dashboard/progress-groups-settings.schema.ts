import { z } from 'zod';

/** PUT /settings/dashboard/progress-groups body (contract 0.15.952). The database checks the same rules again. */
export const progressGroupsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    group: z.enum(['region', 'contractor']),
    weights: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), z.number().gt(0).max(100)),
  })
  .strict();
