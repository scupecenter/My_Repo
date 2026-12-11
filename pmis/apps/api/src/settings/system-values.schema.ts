import { z } from "zod";

/** PUT /settings/system-values/{group} body (contract 0.15.2785, 0.15.9615 adds the string kind). The database checks the ranges of each key again. */
export const systemValuesPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    values: z
      .record(
        z.string().min(1).max(80),
        z.union([z.number(), z.boolean(), z.string().max(253), z.array(z.union([z.number(), z.string().max(200)])).max(200)]),
      )
      .refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 50),
  })
  .strict();

export const systemValuesGroupSchema = z.string().regex(/^[a-z_]{2,30}$/);
