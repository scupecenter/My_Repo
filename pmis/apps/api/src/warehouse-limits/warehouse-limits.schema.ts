import { z } from 'zod';
import { WAREHOUSE_LIMIT_RANGES } from './warehouse-limits';

const n = (k: keyof typeof WAREHOUSE_LIMIT_RANGES) => z.number().int().min(WAREHOUSE_LIMIT_RANGES[k][0]).max(WAREHOUSE_LIMIT_RANGES[k][1]);

/** PUT /settings/warehouse-limits body (contract 0.15.2774). The database checks the same ranges again. */
export const warehouseLimitsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    list_cap: n('list_cap'),
    flow_cap: n('flow_cap'),
  })
  .strict();
