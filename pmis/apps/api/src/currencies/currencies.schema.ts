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

/** POST /settings/currencies/rates body (contract 0.15.2781). The database checks the same rules again (listed codes, a different currency, a date that is not in the future). */
export const currencyRatePostSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    rate_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    from: z.string().regex(/^[A-Z]{3}$/),
    to: z.string().regex(/^[A-Z]{3}$/),
    rate: z.number().gt(0).lt(1_000_000_000_000),
  })
  .strict();
