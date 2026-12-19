import { z } from "zod";

/** PUT /settings/map-google-key body (contract 0.15.9635). The key is write-only: a Google API key, or clear to remove it. The database checks the same rules again. */
export const mapGoogleKeyPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    /** A Google Maps API key: letters, digits, dash, underscore, 20 to 100 characters. */
    key: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{20,100}$/)
      .optional(),
    clear: z.boolean().optional(),
  })
  .strict()
  // Exactly one door per save: a new key, or clear to remove it. Both (or neither) is refused, never silently one of them.
  .refine((v) => (v.key !== undefined) !== (v.clear === true), {
    message: 'Save a key, or clear it, not both and not neither.',
    path: ['key'],
  });

/** POST /settings/map-google-key/test body: a key to test before saving, or empty to test the stored key. The test calls each configured Google service once. */
export const mapGoogleKeyTestSchema = z
  .object({
    key: z.string().trim().regex(/^[A-Za-z0-9_-]{20,100}$/).optional(),
  })
  .strict();

/** GET /maps/google/geocode query: the address to look up, 1 to 200 characters. */
export const geocodeQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
  })
  .strict();

/** GET /maps/google/tiles/:layer/:z/:x/:y path: the layer and the tile, inside the world. */
export const tileParamsSchema = z
  .object({
    layer: z.enum(["roadmap", "satellite"]),
    z: z.coerce.number().int().min(0).max(19),
    x: z.coerce.number().int().min(0),
    y: z.coerce.number().int().min(0),
  })
  .strict()
  .refine((v) => v.x < 2 ** v.z && v.y < 2 ** v.z, { message: "The tile is outside the world." });

/** GET /maps/google/reverse query: a point inside the world. */
export const reverseQuerySchema = z
  .object({
    lat: z.coerce.number().min(-85).max(85),
    lon: z.coerce.number().min(-180).max(180),
  })
  .strict();

/** GET /maps/google/places/autocomplete query: text, the billed session, an optional bias point. */
export const autocompleteQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
    session: z.string().trim().min(1).max(100),
    lat: z.coerce.number().min(-85).max(85).optional(),
    lon: z.coerce.number().min(-180).max(180).optional(),
  })
  .strict();

/** GET /maps/google/places/:id path and query. */
export const placeParamSchema = z.object({ id: z.string().trim().min(1).max(300) }).strict();
export const placeQuerySchema = z.object({ session: z.string().trim().min(1).max(100) }).strict();

/** GET /maps/google/route query: 2 to 25 points as "lat,lon;lat,lon". */
export const routeQuerySchema = z
  .object({
    points: z
      .string()
      .trim()
      .max(2000)
      .refine((v) => {
        const parts = v.split(";");
        if (parts.length < 2 || parts.length > 25) return false;
        return parts.every((part) => {
          const [lat, lon, extra] = part.split(",");
          const la = Number(lat), lo = Number(lon);
          return extra === undefined && Number.isFinite(la) && Number.isFinite(lo) && la >= -85 && la <= 85 && lo >= -180 && lo <= 180;
        });
      }, { message: "2 to 25 points as lat,lon separated by ;" }),
  })
  .strict();

// PLAN14-08: every maps setting declares owner, scope, actual reader and disable effect.
export interface MapSettingDecl { key: string; owner: string; scope: string; reader: string; disable_effect: string }
export const MAP_SETTINGS_CATALOGUE: MapSettingDecl[] = [
  { key: 'map.enabled', owner: 'System Admin', scope: 'system', reader: 'SiteMap/TileMap + maps service doors', disable_effect: 'maps off: no tiles, pins, routes or map links are shown; site data and grants stay' },
  { key: 'map.tile_source', owner: 'System Admin', scope: 'system', reader: 'TileMap tile layer selection', disable_effect: 'google source requires google_enabled + sealed key, otherwise the free default source is used' },
  { key: 'map.geocoding_provider', owner: 'System Admin', scope: 'system', reader: 'maps geocoding door', disable_effect: 'google provider requires google_enabled + sealed key, otherwise geocoding stays on the free provider' },
  { key: 'map.google_enabled', owner: 'System Admin', scope: 'system', reader: 'maps-google.service.ts GOOGLE_HOSTS doors + MapSettings google section', disable_effect: 'off (default): no Google host is called, no paid usage accrues; Google Maps is a paid settings option only' },
  { key: 'map.google_key', owner: 'System Admin', scope: 'system', reader: 'sealed key store read server-side by maps-google.service.ts only', disable_effect: 'clearing the key disables every Google service until a new key is entered and tested; the key is write-only and never displayed' },
  { key: 'map.google_layer', owner: 'System Admin', scope: 'system', reader: 'SiteMap Google layer (roadmap/satellite)', disable_effect: 'ignored while google_enabled is off; presentation only, never changes what a person may see' },
  { key: 'map.google_region', owner: 'System Admin', scope: 'system', reader: 'maps-google.service.ts region parameter', disable_effect: 'empty region sends no region bias; results stay inside the caller authorised scope' },
  { key: 'map.google_services', owner: 'System Admin', scope: 'system', reader: 'maps-google.service.ts per-service switches (7 service keys)', disable_effect: 'a disabled service door refuses before any external call and accrues no usage' },
  { key: 'map.google_caps', owner: 'System Admin', scope: 'system', reader: 'usage cap/hard_stop guard (reservation 9446) in maps-google.service.ts', disable_effect: 'reaching the cap hard-stops paid calls; free sources keep working' },
  { key: 'map.google_tier_alert', owner: 'System Admin', scope: 'system', reader: 'maps usage alert rule', disable_effect: 'no alert is raised; the cap/hard_stop guard still applies' },
];
