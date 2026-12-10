import { z } from 'zod';

/** PUT /settings/register-page-size body (contract 0.15.4070). The database checks the bounds again (a whole number 10 to 500). */
export const registerPageSizePutSchema = z
  .object({ reason: z.string().trim().min(3).max(1000), page_size: z.number().int().min(10).max(500) })
  .strict();
