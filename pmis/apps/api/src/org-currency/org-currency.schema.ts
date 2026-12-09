import { z } from 'zod';

/** PUT /settings/org-currency body (contract 0.15.2779). The database checks the code and the position again. */
export const orgCurrencyPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    code: z.string().trim().length(3),
    symbol_position: z.enum(['locale', 'before', 'after']),
  })
  .strict();
