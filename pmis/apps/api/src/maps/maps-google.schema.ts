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

/** A globally routable IP address: no private, loopback, link-local, CGNAT, documentation,
 * benchmarking, multicast or reserved range, and no IPv4-mapped IPv6 hiding a private IPv4. */
export function isPublicIpAddress(ip: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    if ([a, b, c, Number(v4[4])].some((n) => n > 255)) return false;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a >= 224) return false;
    return true;
  }
  const host = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (mapped) return isPublicIpAddress(mapped[1]!);
  if (!host.includes(":")) return false;
  // Global unicast only (2000::/3), minus the documentation prefix 2001:db8::/32.
  const first = host.startsWith("::") ? 0 : parseInt(host.split(":")[0]!, 16);
  if (!(first >= 0x2000 && first <= 0x3fff)) return false;
  if (first === 0x2001 && /^2001:0?db8:/.test(host)) return false;
  return true;
}

/** An https service address for the alternative provider: no credentials, no fragment, no private or loopback host.
 * This is the lexical half only; the fetch itself resolves the host and pins the validated addresses. */
export function isPublicHttpsUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || u.hash) return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":") || host.startsWith("[")) return isPublicIpAddress(host);
  return host.includes(".");
}

const httpsUrl = z.string().trim().max(500).refine((v) => v === "" || isPublicHttpsUrl(v), { message: "An https address on a public host." });
const tileTemplate = z.string().trim().max(500).refine(
  (v) => v === "" || (isPublicHttpsUrl(v.replace("{z}", "1").replace("{x}", "1").replace("{y}", "1")) && v.includes("{z}") && v.includes("{x}") && v.includes("{y}")),
  { message: "An https tile template with {z}, {x} and {y}." },
);

/** PUT /settings/map-alternative-provider body (contract 0.15.9994). The key is write-only. */
export const mapAlternativePutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    provider_name: z.string().trim().max(100),
    geocode_base_url: httpsUrl,
    route_base_url: httpsUrl,
    tile_url_template: tileTemplate,
    cap_monthly: z.number().int().min(0).max(10_000_000),
    hard_stop: z.boolean(),
    key: z.string().trim().min(8).max(200).optional(),
    clear_key: z.boolean().optional(),
    clear: z.boolean().optional(),
  })
  .strict()
  .refine((v) => !(v.key && v.clear_key), { message: "Save a key, or clear it, not both.", path: ["key"] })
  .refine((v) => !v.enabled || v.geocode_base_url !== "" || v.route_base_url !== "" || v.tile_url_template !== "", {
    message: "Enter at least one service address before enabling the alternative provider.", path: ["enabled"],
  });

/** POST /settings/map-alternative-provider/test body: entered values, or empty to test the stored configuration. */
export const mapAlternativeTestSchema = z
  .object({
    geocode_base_url: httpsUrl.optional(),
    route_base_url: httpsUrl.optional(),
    tile_url_template: tileTemplate.optional(),
    key: z.string().trim().min(8).max(200).optional(),
  })
  .strict();

/** GET /maps/alternative/tiles/:z/:x/:y path. */
export const altTileParamsSchema = z
  .object({
    z: z.coerce.number().int().min(0).max(19),
    x: z.coerce.number().int().min(0),
    y: z.coerce.number().int().min(0),
  })
  .strict()
  .refine((v) => v.x < 2 ** v.z && v.y < 2 ** v.z, { message: "The tile is outside the world." });

/** GET /maps/alternative/places/autocomplete query (session accepted for symmetry, never sent out). */
export const altAutocompleteQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
    session: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
