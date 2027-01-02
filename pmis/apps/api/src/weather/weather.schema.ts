import { z } from "zod";
import { WEATHER_LOCAL_FIELDS } from "./weather-activation";

/** Admin custom field mapping + conflict policy (package 12 completion). */
const weatherMappingSchema = z.partialRecord(
  z.enum(WEATHER_LOCAL_FIELDS),
  z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
).optional();
const weatherConflictSchema = z.enum(["provider_wins", "keep_last_good", "manual"]).optional();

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
    field_mapping: weatherMappingSchema,
    conflict_policy: weatherConflictSchema,
  })
  .strict();

/**
 * POST /settings/weather/test body (package 12): the exact configuration
 * being proved, every field required and whole; an unknown provider or an
 * extra field (a secret, say) is refused, never silently coerced.
 */
export const weatherTestSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean().optional(),
    provider: z.enum(["open_meteo", "met_no"]),
    days: z.number().int().min(1).max(7),
    refresh_minutes: z.number().int().min(60).max(1440),
    rain_mm: z.number().int().min(1).max(500),
    wind_kmh: z.number().int().min(10).max(300),
    heat_c: z.number().int().min(20).max(60),
    field_mapping: weatherMappingSchema,
    conflict_policy: weatherConflictSchema,
  })
  .strict();

/** DELETE /settings/weather body (package 12): a reason is always required. */
export const weatherDeleteSchema = z
  .object({ reason: z.string().trim().min(3).max(1000) })
  .strict();

const pageInt = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : Number(v)))
    .pipe(z.number().int().min(min).max(max));

/**
 * GET /weather/forecast query: an optional comma list of site ids (at most
 * 500); absent = every active site the caller can see. Pagination
 * (package 12): limit 1..2000 (default 2000, the old cap) and offset,
 * over the caller's visible sites in id order; the answer carries
 * total/limit/offset beside the page.
 */
export const weatherForecastQuerySchema = z
  .object({
    site_ids: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : []))
      .pipe(z.array(z.string().uuid()).max(500)),
    limit: pageInt(2000, 1, 2000),
    offset: pageInt(0, 0, 100000),
  })
  .strict();
