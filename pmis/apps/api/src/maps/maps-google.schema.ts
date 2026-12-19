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

// PLAN14-08: every maps option declares owner, scope, input field, default, priority,
// policy version, its actual reader and the effect of disabling it. Defaults are the
// seed/CFG_DEFAULT/GOOGLE_BLOCK_DEFAULT values; the two Google switches and the sealed
// key gate every paid call before any feature switch or cap is read.
export interface MapSettingDecl {
  key: string; owner: string; scope: string; input: string; default_value: unknown;
  priority: string; policy_version: string; reader: string; disable_effect: string;
}
const MAP_POLICY = 'ui.features value version (increments on every admin save; If-Match on save)';
const KEY_POLICY = 'map_google_key version (increments on every key save/clear; If-Match on save)';
const GOOGLE_GATE = 'map.google_enabled AND map.google.enabled AND a sealed key gate first; then this option';
export const MAP_SETTINGS_CATALOGUE: MapSettingDecl[] = [
  { key: 'map.enabled', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map: maps switch', default_value: false, priority: 'master switch: off means no tile layer whatever the provider settings say', policy_version: MAP_POLICY, reader: 'tilesOn() in SiteMap/TileMap', disable_effect: 'maps off: no tiles, pins, routes or map links are shown; site data and grants stay' },
  { key: 'map.tile_source', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map: tile source select', default_value: 'self_hosted', priority: 'google source is offered only when google_enabled and the road/satellite feature are on; a person pick wins over the default base', policy_version: MAP_POLICY, reader: 'TileMap tile layer + maps-google status road_tiles/satellite', disable_effect: 'self_hosted (default) uses the free tile address; google without google_enabled/key is refused at save and never called' },
  { key: 'map.geocoding_provider', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map: geocoding provider select', default_value: 'none', priority: GOOGLE_GATE, policy_version: MAP_POLICY, reader: 'maps-google gate() geocoding + status geocoding', disable_effect: 'none: Google geocoding door refuses (404) and accrues no usage' },
  { key: 'map.google_enabled', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map: Google Maps switch', default_value: false, priority: 'first Google gate, with map.google.enabled and the sealed key; all three must be on', policy_version: MAP_POLICY, reader: 'maps-google.service.ts status/gate/tile doors', disable_effect: 'off (default): no Google host is called, no paid usage accrues; Google Maps is a paid settings option only' },
  { key: 'map.google_key', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map: sealed key field (write-only, test button)', default_value: 'not configured', priority: 'no key, no Google call, whatever the switches say; tested before save', policy_version: KEY_POLICY, reader: 'sealed key store read server-side by maps-google.service.ts only', disable_effect: 'clearing the key disables every Google service until a new key is entered and tested; the key is write-only and never displayed' },
  { key: 'map.google_layer', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map: Google layer select', default_value: 'roadmap', priority: 'road_tiles feature gates roadmap, satellite feature gates satellite; a person base pick wins on screen', policy_version: MAP_POLICY, reader: 'SiteMap Google layer + tile session layer', disable_effect: 'ignored while google_enabled is off; presentation only, never changes what a person may see' },
  { key: 'map.google_region', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map: Google region text field (2 letters)', default_value: '', priority: 'wins over map.google.region for every consumer (status, geocoding, places, tiles)', policy_version: MAP_POLICY, reader: 'maps-google.service.ts region()', disable_effect: 'empty falls back to map.google.region; both empty sends no region bias, results stay inside the caller authorised scope' },
  { key: 'map.google.enabled', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: enabled switch', default_value: false, priority: 'second Google gate, with map.google_enabled and the sealed key; all three must be on', policy_version: MAP_POLICY, reader: 'maps-google.service.ts status features + gate()', disable_effect: 'off (default): every Google feature is off and no paid usage accrues, even with google_enabled on' },
  { key: 'map.google.default_provider', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: default provider select', default_value: 'osm', priority: 'decides the first base only when both providers are offered; a person pick wins, an unoffered pick falls back to this default', policy_version: MAP_POLICY, reader: 'SiteMap defaultBase', disable_effect: 'osm (default) opens on the free tiles; google opens on the Google layer only when it is actually offered' },
  { key: 'map.google.geocoding', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: geocoding switch', default_value: true, priority: GOOGLE_GATE + '; geocoding_provider must also be google', policy_version: MAP_POLICY, reader: 'maps-google gate(geocoding) + status features.geocoding', disable_effect: 'off: geocoding/reverse doors refuse (404) before any external call, no usage accrues' },
  { key: 'map.google.places', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: places switch', default_value: true, priority: GOOGLE_GATE, policy_version: MAP_POLICY, reader: 'maps-google gate(places) + status features.places', disable_effect: 'off: places autocomplete/details doors refuse (404), no usage accrues' },
  { key: 'map.google.routing', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: routing switch', default_value: true, priority: GOOGLE_GATE, policy_version: MAP_POLICY, reader: 'maps-google gate(routing) + status features.routing', disable_effect: 'off: route door refuses (404), no usage accrues' },
  { key: 'map.google.road_tiles', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: road tiles switch', default_value: true, priority: GOOGLE_GATE + '; tile_source google and layer roadmap', policy_version: MAP_POLICY, reader: 'maps-google status features.road_tiles + tile door', disable_effect: 'off: Google road layer is not offered, free tiles keep working' },
  { key: 'map.google.satellite', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: satellite switch', default_value: true, priority: GOOGLE_GATE + '; tile_source google and layer satellite', policy_version: MAP_POLICY, reader: 'maps-google status features.satellite + tile door', disable_effect: 'off: Google satellite layer is not offered, free tiles keep working' },
  { key: 'map.google.street_view', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: Street View switch', default_value: true, priority: GOOGLE_GATE, policy_version: MAP_POLICY, reader: 'maps-google status features.street_view (link offer)', disable_effect: 'off: no Street View link is offered; site data and grants stay' },
  { key: 'map.google.click_pin', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: click-to-pin switch', default_value: true, priority: GOOGLE_GATE, policy_version: MAP_POLICY, reader: 'maps-google status features.click_pin, read by SiteMap pinOn', disable_effect: 'off: clicking the map drops no pin; existing pins and coordinates stay' },
  { key: 'map.google.tier', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: tier select', default_value: 'free', priority: 'a note for the admin only: caps and hard_stop bound usage whatever the tier says', policy_version: MAP_POLICY, reader: 'maps-google usage() tier + GoogleMapsSettings tier note', disable_effect: 'free (default) shows the free-tier note; paid only changes the note, never a call or a cap' },
  { key: 'map.google.cap_geocoding', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: monthly geocoding cap number field', default_value: 10000, priority: 'counted in maps_google_usage before the call; hard_stop decides refusal at the cap', policy_version: MAP_POLICY, reader: 'maps-google spend() via maps_google_usage_add (9446)', disable_effect: '0 means no cap; reaching a cap with hard_stop refuses paid geocoding, free sources keep working' },
  { key: 'map.google.cap_places', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: monthly places cap number field', default_value: 10000, priority: 'counted in maps_google_usage before the call; hard_stop decides refusal at the cap', policy_version: MAP_POLICY, reader: 'maps-google spend() via maps_google_usage_add (9446)', disable_effect: '0 means no cap; reaching a cap with hard_stop refuses paid places, free sources keep working' },
  { key: 'map.google.cap_routes', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: monthly routes cap number field', default_value: 10000, priority: 'counted in maps_google_usage before the call; hard_stop decides refusal at the cap', policy_version: MAP_POLICY, reader: 'maps-google spend() via maps_google_usage_add (9446)', disable_effect: '0 means no cap; reaching a cap with hard_stop refuses paid routes, free sources keep working' },
  { key: 'map.google.cap_tiles', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: monthly tiles cap number field', default_value: 100000, priority: 'counted in maps_google_usage before the call; hard_stop decides refusal at the cap', policy_version: MAP_POLICY, reader: 'maps-google spend() via maps_google_usage_add (9446)', disable_effect: '0 means no cap; reaching a cap with hard_stop refuses paid tiles, free tiles keep working' },
  { key: 'map.google.alert_percent', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: alert percent number field (1..100)', default_value: 80, priority: 'alert only: never refuses a call; hard_stop and caps still apply', policy_version: MAP_POLICY, reader: 'maps_google_usage_add alert_now + usage() alert flag', disable_effect: '100 alerts only at the cap; no alert setting ever stops or allows a call by itself' },
  { key: 'map.google.hard_stop', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: hard stop switch', default_value: true, priority: 'with a cap above 0, the call that would pass the cap is refused and not counted', policy_version: MAP_POLICY, reader: 'maps_google_usage_add hard-stop guard (9446)', disable_effect: 'off: usage may pass the cap and only the alert fires; on (default) paid calls stop at the cap' },
  { key: 'map.google.region', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Map > Google: country bias text field (2 letters)', default_value: '', priority: 'fallback only: map.google_region wins when set, for every consumer', policy_version: MAP_POLICY, reader: 'maps-google.service.ts region()', disable_effect: 'empty sends no region bias unless google_region is set; results stay inside the caller authorised scope' },
];
