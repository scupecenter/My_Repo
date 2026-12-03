import { z } from "zod";

/** PUT /settings/dashboard body (contract 0.15.24). The database checks the same rules again and answers field errors. */
const code = z.string().min(1).max(60);
const layout = z
  .object({
    order: z.array(code).max(60),
    hidden: z.array(code).max(60),
    // DB-R: the default width (half) and the heading above a card, for everyone without a layout of their own
    half: z.array(code).max(60).optional(),
    sections: z.record(code, z.string().min(1).max(60)).optional(),
  })
  .strict();
const whole = z.number().int().min(0).max(100000).nullable();

export const dashboardSettingsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    targets: z
      .object({ sites_per_batch: whole, monthly_on_air: whole })
      .strict(),
    thresholds: z.record(
      z.string(),
      z.object({ green: z.number(), amber: z.number() }).strict(),
    ),
    tabs: z.object({ pmo: layout, cw: layout, te: layout }).strict(),
    // 0.15.29 (migration 0113): optional; absent keeps the stored value
    stale_idle_days: z.number().int().min(1).max(30).optional(),
  })
  .strict();

/** PUT /settings/dashboard/health-bands body (contract 0.15.435). The database checks the same rules again (green above amber, whole numbers). */
export const healthBandsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    green: z.number().int().min(1).max(100),
    amber: z.number().int().min(0).max(99),
  })
  .strict();

/** PUT /settings/dashboard/index-texts body (contract 0.15.1051): the band edges and the wording of the SPI and CPI labels. The database checks the same rules again. */
const indexTextKeys = ["spi.ahead", "spi.on", "spi.behind", "spi.explain", "cpi.ahead", "cpi.on", "cpi.behind", "cpi.explain", "score.green.label", "score.green.explain", "score.amber.label", "score.amber.explain", "score.red.label", "score.red.explain"] as const;
const indexTexts = z.record(z.enum(indexTextKeys), z.string().max(200));
export const indexTextsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    lower: z.number().gt(0).max(10),
    upper: z.number().gt(0).max(10),
    texts_en: indexTexts,
    texts_ar: indexTexts,
  })
  .strict()
  .refine((b) => b.lower < b.upper, { path: ["lower"], message: "The lower edge must be below the upper edge." });
