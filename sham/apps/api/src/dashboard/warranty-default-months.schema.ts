import { z } from "zod";

/** PUT /settings/warranty-default-months body (contract 0.15.1366). The database checks the same rules again. */
export const warrantyDefaultMonthsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    rows: z
      .array(
        z
          .object({
            contractor: z.string().uuid().nullable(),
            scope: z.string().min(1).max(41).nullable(),
            months: z.number().int().min(1).max(240),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

/** GET /warranty-dlp/default-months query. */
export const warrantyDefaultMonthsLookupSchema = z
  .object({
    site_id: z.string().uuid(),
    contractor: z.string().uuid().optional(),
  })
  .strict();
