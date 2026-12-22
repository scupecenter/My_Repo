import { z } from 'zod';

/** C2-7: GET /settings/group-values?tabs=sla,alerts — one aggregated call for the group-card live values. */
export const groupValuesQuerySchema = z
  .object({
    tabs: z
      .string()
      .trim()
      .max(500)
      .optional()
      .transform((v) => (v === undefined ? undefined : v.split(',').map((s) => s.trim()).filter(Boolean))),
  })
  .strict();

/** C2-7: GET /settings/:key/where-used?scope=portfolio&limit=&offset= — paged for large portfolios. */
export const whereUsedQuerySchema = z
  .object({
    scope: z.enum(['portfolio', 'project']).default('portfolio'),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export type WhereUsedQuery = z.infer<typeof whereUsedQuerySchema>;
