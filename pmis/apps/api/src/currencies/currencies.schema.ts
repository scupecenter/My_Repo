import { z } from 'zod';

const currency = z.object({
  code: z.string().regex(/^[A-Z]{3}$/),
  symbol: z.string().max(8),
  decimals: z.number().int().min(0).max(3),
  active: z.boolean(),
  symbol_after: z.boolean(),
}).strict();

/** PUT /settings/currencies body (contract 0.15.2775). The database checks the same rules again (unique codes, the base is listed and active). */
export const currenciesPutSchema = z
  .object({ reason: z.string().trim().min(3).max(1000), base: z.string().regex(/^[A-Z]{3}$/), list: z.array(currency).min(1).max(30) })
  .strict();
