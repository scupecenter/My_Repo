import { z } from 'zod';
import { NA_LABEL_MAX } from './display-numbers';

/** PUT /settings/display-numbers body (contract 0.15.4732). The database checks the same again. */
export const displayNumbersPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    grouping: z.boolean(),
    arabic_digits: z.boolean(),
    na_label: z.string().max(NA_LABEL_MAX),
  })
  .strict();
