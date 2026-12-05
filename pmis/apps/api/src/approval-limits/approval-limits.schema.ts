import { z } from 'zod';

/** PUT /settings/approval-limits body (contract 0.15.3824). */
export const approvalLimitsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
