import { z } from 'zod';
import { DASH_THRESHOLD_RANGES } from './dashboard-thresholds';

const n = (k: keyof typeof DASH_THRESHOLD_RANGES) => z.number().int().min(DASH_THRESHOLD_RANGES[k][0]).max(DASH_THRESHOLD_RANGES[k][1]);

/** PUT /settings/dashboard-thresholds body (contract 0.15.2780). The database checks the same ranges again. */
export const dashThresholdsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    stale_days: n('stale_days'),
    due_soon_days: n('due_soon_days'),
  })
  .strict();
