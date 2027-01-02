import { z } from "zod";

/** PUT /settings/relation-types body (contract 0.15.4996). The database checks the same rules again and answers field errors. */
const label = z.string().trim().min(1).max(60);
const relationType = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/),
    label_en: label,
    label_ar: label,
    inverse_label_en: label,
    inverse_label_ar: label,
    blocking: z.boolean(),
    active: z.boolean(),
  })
  .strict();

export const relationTypesPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    types: z.array(relationType).max(30),
  })
  .strict();
