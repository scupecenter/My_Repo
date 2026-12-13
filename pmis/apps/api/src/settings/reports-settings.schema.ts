import { z } from "zod";

/** PUT /settings/reports body (migration 9906). The database checks the same rules again and answers field errors. */
const uuid = z.string().uuid();
const scopeSchema = z
  .object({
    portfolio_key: z.string().min(1).max(40).optional(),
    project_key: z.string().min(1).max(40).optional(),
    evm_thresholds: z
      .object({ spi_low: z.number().min(0).max(2).optional(), cpi_low: z.number().min(0).max(2).optional() })
      .strict()
      .optional(),
    board_default_recipients: z.array(uuid).max(20).optional(),
  })
  .strict();

export const reportsSettingsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    version: z.number().int().min(0).optional(),
    favourites: z.record(z.string().min(1).max(80), z.array(z.string().min(1).max(80)).max(100)).optional(),
    logo: z.boolean().optional(),
    header_en: z.string().max(120).optional(),
    header_ar: z.string().max(120).optional(),
    formats: z.record(z.string().min(1).max(60), z.array(z.enum(["csv", "pdf", "email"])).max(3)).optional(),
    row_limit: z.number().int().min(100).max(5000).optional(),
    hidden: z.array(z.string().min(1).max(200)).max(50).optional(),
    retention_days: z.number().int().min(30).max(3650).optional(),
    snapshot_retention_days: z.number().int().min(7).max(3650).optional(),
    default_recipients_per_team: z.record(z.string().min(1).max(80), z.array(uuid).max(20)).optional(),
    default_format: z.enum(["pdf", "xlsx", "csv"]).optional(),
    mail_language: z.enum(["ar", "en", "recipient"]).optional(),
    scope: scopeSchema.optional(),
    certified_sources: z.array(z.string().min(1).max(80)).max(100).optional(),
    // ISO-DEEP-E-PROB-01: admin-addable ready-report catalogue entries over the same report_key;
    // disabled by default until an admin enables each entry.
    catalogue_entries: z.array(z.object({
      report_key: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
      label_en: z.string().trim().min(1).max(120),
      label_ar: z.string().trim().min(1).max(120),
      source: z.string().regex(/^src_[a-z0-9_]{1,60}$/),
      enabled: z.boolean().default(false),
    }).strict()).max(100).optional(),
  })
  .strict();

/** POST /exports/library/favourite body (migration 9906). */
export const reportFavouriteSchema = z
  .object({
    report_key: z.string().min(1).max(200),
    favourite: z.boolean(),
    label: z.string().min(1).max(200).optional(),
  })
  .strict();

/** POST /exports/library/recent body (migration 9906). */
export const reportRecentSchema = z
  .object({ report_key: z.string().min(1).max(200), label: z.string().min(1).max(200) })
  .strict();
