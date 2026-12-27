import { z } from "zod";

export const mapProviderParamSchema = z.object({
  provider: z.enum(["google", "nominatim", "osrm", "mapbox", "here"]),
}).strict();

/** PUT /settings/maps-providers/:provider — config + optional sealed secret. Saving always
 * disables the provider and invalidates the previous test (fingerprint changes). */
export const mapProviderPutSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  config: z.record(z.string(), z.unknown()).default({}),
  /** Write-only sealed secret; omit to keep, clear_secret to remove. Never returned. */
  secret: z.string().trim().min(8).max(500).optional(),
  clear_secret: z.boolean().optional(),
  field_mapping: z.record(z.string().max(80), z.string().max(80)).default({}),
  conflict_policy: z.enum(["manual", "provider_wins", "local_wins"]).default("manual"),
}).strict().refine((v) => !(v.secret && v.clear_secret), { message: "Save a secret, or clear it, not both.", path: ["secret"] });

export const mapProviderTestSchema = z.object({
  secret: z.string().trim().min(8).max(500).optional(),
}).strict();

export const mapGeocodeQuerySchema = z.object({
  provider: z.enum(["google", "nominatim", "mapbox", "here"]),
  q: z.string().trim().min(1).max(200),
  cursor: z.string().trim().max(500).optional(),
}).strict();

export const mapReverseQuerySchema = z.object({
  provider: z.enum(["google", "nominatim", "mapbox", "here"]),
  lat: z.coerce.number().min(-85).max(85),
  lon: z.coerce.number().min(-180).max(180),
}).strict();

export const mapRouteQuerySchema = z.object({
  provider: z.enum(["google", "osrm", "mapbox", "here"]),
  points: z.string().trim().max(2000).refine((v) => {
    const parts = v.split(";");
    return parts.length >= 2 && parts.length <= 25 && parts.every((part) => {
      const [lat, lon, extra] = part.split(",");
      const la = Number(lat), lo = Number(lon);
      return extra === undefined && Number.isFinite(la) && Number.isFinite(lo) && la >= -85 && la <= 85 && lo >= -180 && lo <= 180;
    });
  }, { message: "2 to 25 points as lat,lon separated by ;" }),
}).strict();

/** Inbound apply: link a provider place to a site (real FK) through the admin field mapping. */
export const mapLinkApplySchema = z.object({
  provider: z.enum(["google", "nominatim", "mapbox", "here"]),
  external_id: z.string().trim().min(1).max(300),
  site_id: z.string().uuid(),
  record: z.record(z.string(), z.unknown()),
}).strict();

export const mapTileParamsSchema = z.object({
  provider: z.enum(["google", "nominatim", "mapbox", "here"]),
  z: z.coerce.number().int().min(0).max(22),
  x: z.coerce.number().int().min(0),
  y: z.coerce.number().int().min(0),
}).strict().refine((v) => v.x < 2 ** v.z && v.y < 2 ** v.z, { message: "Tile coordinates are outside the zoom level." });
