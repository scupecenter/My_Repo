import { z } from 'zod';
import { WORKLOAD_LIMIT_RANGES } from './workload-limits';

const n = (k: keyof typeof WORKLOAD_LIMIT_RANGES) => z.number().int().min(WORKLOAD_LIMIT_RANGES[k][0]).max(WORKLOAD_LIMIT_RANGES[k][1]);

/** PUT /settings/workload-limits body (contract 0.15.4132). The database checks the same ranges again. */
export const workloadLimitsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    open_per_person: n('open_per_person'),
    late_per_person: n('late_per_person'),
  })
  .strict();
