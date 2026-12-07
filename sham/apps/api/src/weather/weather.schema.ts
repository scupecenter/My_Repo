import { z } from "zod";

/** PUT /settings/weather body (contract 0.15.2770). The database checks the same rules again. */
export const weatherConfigPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    provider: z.enum(["open_meteo", "met_no"]),
    days: z.number().int().min(1).max(7),
    refresh_minutes: z.number().int().min(60).max(1440),
    rain_mm: z.number().int().min(1).max(500),
    wind_kmh: z.number().int().min(10).max(300),
    heat_c: z.number().int().min(20).max(60),
  })
  .strict();

/** GET /weather/forecast query: an optional comma list of site ids (at most 500); absent = every active site the caller can see. */
export const weatherForecastQuerySchema = z
  .object({
    site_ids: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : []))
      .pipe(z.array(z.string().uuid()).max(500)),
  })
  .strict();
