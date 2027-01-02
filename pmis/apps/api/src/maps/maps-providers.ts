import { createHash } from "node:crypto";
import { CONNECTOR_TEMPLATES } from "../integrations/framework/connector-templates";

/**
 * Unified maps/geocoding/routing provider catalogue (packages 26 + 46).
 * Google Maps plus Nominatim, OSRM, Mapbox and HERE behind one contract:
 * every provider is OFF by default, lives in the "maps" settings tab with
 * Arabic/English labels, keeps its secret sealed in the database (never in
 * env, never returned), is called only through pinned-https from the server,
 * and activates only after a connection test whose fingerprint matches the
 * exact saved config + secret. Any later edit changes the fingerprint and
 * invalidates the test, so activation must be re-proved.
 */
export type MapProviderKey = "google" | "nominatim" | "osrm" | "mapbox" | "here";
export type MapOperation = "geocode" | "reverse" | "places" | "route" | "tiles" | "test";
export const MAP_TEST_FRESH_MS = 7 * 24 * 60 * 60 * 1000;

export interface MapProviderDef {
  key: MapProviderKey;
  template_key: string;
  tab: "maps";
  label_en: string;
  label_ar: string;
  default_enabled: false;
  secret_required: boolean;
  secret_fields: string[];
  hosts: string[];
  operations: MapOperation[];
  pagination: "cursor" | "offset" | "page_token" | "exclude_ids" | "none";
  default_config: Record<string, unknown>;
  config_fields: { key: string; kind: string; label_en: string; label_ar: string; options?: string[] }[];
  attribution: string;
}

/** Derived from the central connector catalogue; there is no parallel maps list. */
export const MAP_PROVIDERS: MapProviderDef[] = CONNECTOR_TEMPLATES
  .filter((t) => t.tab === "maps" && t.maps_provider)
  .map((t) => ({
    key: t.maps_provider as MapProviderKey,
    template_key: t.key,
    tab: "maps" as const,
    label_en: t.label_en ?? t.display_name,
    label_ar: t.label_ar ?? t.display_name,
    default_enabled: false as const,
    secret_required: t.secret_fields.length > 0,
    secret_fields: [...t.secret_fields],
    hosts: [...(t.hosts ?? [])],
    operations: [...(t.operations ?? [])] as MapOperation[],
    pagination: t.pagination ?? "none",
    default_config: structuredClone(t.config_defaults),
    config_fields: structuredClone(t.config_fields ?? []),
    attribution: t.attribution ?? t.display_name,
  }));

export const mapProvider = (key: string): MapProviderDef | null =>
  MAP_PROVIDERS.find((p) => p.key === key) ?? null;
export const mapTemplateKey = (key: string): string => mapProvider(key)?.template_key ?? key;

/** Stable fingerprint of provider + config + secret hash. The raw secret is never an input here. */
export function providerFingerprint(provider: string, config: unknown, secretHash: string): string {
  const canonical = JSON.stringify(sortKeys({ provider, config: config ?? {}, secret_hash: secretHash }));
  return createHash("sha256").update(canonical).digest("hex");
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)]));
  }
  return v;
}
export const secretHashOf = (secret: string): string =>
  secret ? createHash("sha256").update(secret).digest("hex") : "";

/** Activation proof: enabled, passed, fingerprint-bound, and tested within the freshness window. */
export function activationValid(
  s: { enabled: boolean; fingerprint: string; test_fingerprint: string | null; test_status: string | null; tested_at?: string | null },
  now = Date.now(),
): boolean {
  const tested = s.tested_at ? Date.parse(s.tested_at) : Number.NaN;
  return s.enabled && s.test_status === "passed" && !!s.test_fingerprint && s.test_fingerprint === s.fingerprint
    && Number.isFinite(tested) && tested <= now && now - tested <= MAP_TEST_FRESH_MS;
}
export function testFresh(testedAt: string | null | undefined, now = Date.now()): boolean {
  const t = testedAt ? Date.parse(testedAt) : Number.NaN;
  return Number.isFinite(t) && t <= now && now - t <= MAP_TEST_FRESH_MS;
}

export interface ProviderInput { q?: string; lat?: number; lon?: number; points?: [number, number][]; cursor?: string; z?: number; x?: number; y?: number }
export interface ProviderRequest { method: "GET" | "POST"; url: string; headers: Record<string, string>; body?: string }

const enc = encodeURIComponent;
function baseUrl(config: Record<string, unknown>, fallback: string, hosts: string[]): string {
  const raw = typeof config.base_url === "string" && config.base_url ? config.base_url : fallback;
  const u = new URL(raw);
  if (u.protocol !== "https:" || !hosts.includes(u.hostname)) throw new Error("provider base_url host is not allowlisted");
  return raw.replace(/\/$/, "");
}

/**
 * One native request per provider/operation. Secrets travel only in headers:
 * Google X-Goog-Api-Key (Geocoding v4 / Places / Routes / Tiles), Mapbox and
 * HERE Authorization: Bearer. No provider secret is ever placed in a URL.
 */
export function buildProviderRequest(provider: MapProviderKey, op: MapOperation, input: ProviderInput, secret: string, config: Record<string, unknown>): ProviderRequest {
  const lang = typeof config.language === "string" && config.language ? config.language : "ar";
  const json = { Accept: "application/json" };
  const limit = Math.min(Math.max(Number(config.limit ?? 20) || 20, 1), 100);
  switch (provider) {
    case "google": {
      const headers = { ...json, "X-Goog-Api-Key": secret };
      const region = typeof config.region === "string" && config.region ? `&regionCode=${enc(config.region.toUpperCase())}` : "";
      if (op === "geocode" || op === "test")
        return { method: "GET", headers: { ...headers, "X-Goog-FieldMask": "results.formattedAddress,results.location,results.placeId" },
          url: `https://geocode.googleapis.com/v4/geocode/address/${enc(input.q ?? "Tripoli")}?languageCode=${enc(lang)}${region}` };
      if (op === "reverse")
        return { method: "GET", headers: { ...headers, "X-Goog-FieldMask": "results.formattedAddress,results.location,results.placeId" },
          url: `https://geocode.googleapis.com/v4/geocode/location/${input.lat},${input.lon}?languageCode=${enc(lang)}${region}` };
      if (op === "places")
        return { method: "POST", url: "https://places.googleapis.com/v1/places:searchText",
          headers: { ...headers, "Content-Type": "application/json", "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,nextPageToken" },
          body: JSON.stringify({ textQuery: input.q ?? "", languageCode: lang, pageSize: 20, ...(input.cursor ? { pageToken: input.cursor } : {}) }) };
      if (op === "tiles")
        return { method: "POST", url: "https://tile.googleapis.com/v1/createSession",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ mapType: config.layer === "satellite" ? "satellite" : "roadmap", language: lang, ...(config.region ? { region: String(config.region).toUpperCase() } : {}) }) };
      const pts = input.points ?? [];
      return { method: "POST", url: "https://routes.googleapis.com/directions/v2:computeRoutes",
        headers: { ...headers, "Content-Type": "application/json", "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline" },
        body: JSON.stringify({ origin: { location: { latLng: { latitude: pts[0]?.[0], longitude: pts[0]?.[1] } } },
          destination: { location: { latLng: { latitude: pts[pts.length - 1]?.[0], longitude: pts[pts.length - 1]?.[1] } } },
          intermediates: pts.slice(1, -1).map(([latitude, longitude]) => ({ location: { latLng: { latitude, longitude } } })),
          travelMode: "DRIVE", languageCode: lang }) };
    }
    case "nominatim": {
      const base = baseUrl(config, "https://nominatim.openstreetmap.org", ["nominatim.openstreetmap.org"]);
      if (op === "tiles")
        return { method: "GET", url: `https://tile.openstreetmap.org/${input.z}/${input.x}/${input.y}.png`, headers: { Accept: "image/png" } };
      const cc = typeof config.country_codes === "string" && config.country_codes ? `&countrycodes=${enc(config.country_codes)}` : "";
      if (op === "reverse")
        return { method: "GET", url: `${base}/reverse?format=jsonv2&lat=${input.lat}&lon=${input.lon}&accept-language=${enc(lang)}`, headers: json };
      const exclude = input.cursor ? `&exclude_place_ids=${enc(input.cursor)}` : "";
      return { method: "GET", url: `${base}/search?format=jsonv2&q=${enc(input.q ?? "Tripoli")}&limit=${limit}&accept-language=${enc(lang)}${cc}${exclude}`, headers: json };
    }
    case "osrm": {
      const base = baseUrl(config, "https://router.project-osrm.org", ["router.project-osrm.org"]);
      const profile = ["driving", "cycling", "walking"].includes(String(config.profile)) ? String(config.profile) : "driving";
      const pts = (input.points?.length ? input.points : [[32.9, 13.2], [32.8, 13.1]] as [number, number][]).map(([la, lo]) => `${lo},${la}`).join(";");
      return { method: "GET", url: `${base}/route/v1/${profile}/${pts}?overview=full&geometries=polyline&steps=false`, headers: json };
    }
    case "mapbox": {
      const headers = { ...json, Authorization: `Bearer ${secret}` };
      const profile = ["driving", "walking", "cycling"].includes(String(config.profile)) ? String(config.profile) : "driving";
      const country = typeof config.country === "string" && config.country ? `&country=${enc(config.country)}` : "";
      if (op === "tiles") {
        const style = typeof config.style === "string" && /^[a-z0-9_-]+\/[a-z0-9_-]+$/i.test(config.style) ? config.style : "mapbox/streets-v12";
        return { method: "GET", url: `https://api.mapbox.com/styles/v1/${style}/tiles/512/${input.z}/${input.x}/${input.y}@2x`, headers: { Accept: "image/png", Authorization: `Bearer ${secret}` } };
      }
      if (op === "route") {
        const pts = (input.points ?? []).map(([la, lo]) => `${lo},${la}`).join(";");
        return { method: "GET", url: `https://api.mapbox.com/directions/v5/mapbox/${profile}/${pts}?overview=full&geometries=polyline`, headers };
      }
      if (op === "reverse")
        return { method: "GET", url: `https://api.mapbox.com/search/geocode/v6/reverse?longitude=${input.lon}&latitude=${input.lat}&language=${enc(lang)}`, headers };
      return { method: "GET", url: `https://api.mapbox.com/search/geocode/v6/forward?q=${enc(input.q ?? "Tripoli")}&language=${enc(lang)}&limit=10${country}`, headers };
    }
    case "here": {
      const headers = { ...json, Authorization: `Bearer ${secret}` };
      const offset = Math.max(Number(input.cursor ?? 0) || 0, 0);
      if (op === "tiles")
        return { method: "GET", url: `https://maps.hereapi.com/v3/base/mc/${input.z}/${input.x}/${input.y}/png8?style=explore.day&size=512&lang=${enc(lang)}`,
          headers: { Accept: "image/png", Authorization: `Bearer ${secret}` } };
      if (op === "route") {
        const pts = input.points ?? [];
        const via = pts.slice(1, -1).map(([la, lo]) => `&via=${la},${lo}`).join("");
        return { method: "GET", url: `https://router.hereapi.com/v8/routes?transportMode=${enc(String(config.transport_mode ?? "car"))}&origin=${pts[0]?.[0]},${pts[0]?.[1]}&destination=${pts[pts.length - 1]?.[0]},${pts[pts.length - 1]?.[1]}${via}&return=summary,polyline&lang=${enc(lang)}`, headers };
      }
      if (op === "reverse")
        return { method: "GET", url: `https://revgeocode.search.hereapi.com/v1/revgeocode?at=${input.lat},${input.lon}&lang=${enc(lang)}&limit=${limit}`, headers };
      if (op === "places")
        return { method: "GET", url: `https://discover.search.hereapi.com/v1/discover?q=${enc(input.q ?? "")}&at=${input.lat ?? 32.9},${input.lon ?? 13.2}&lang=${enc(lang)}&limit=${limit}&offset=${offset}`, headers };
      return { method: "GET", url: `https://geocode.search.hereapi.com/v1/geocode?q=${enc(input.q ?? "Tripoli")}&lang=${enc(lang)}&limit=${limit}&offset=${offset}`, headers };
    }
  }
}

/** Native next cursor for a list page, or null at the end. No fixed page cap. */
export function nextCursor(provider: MapProviderKey, payload: unknown, items: NormalizedPlace[], input: ProviderInput, config: Record<string, unknown>): string | null {
  const rec = (payload ?? {}) as Record<string, unknown>;
  if (provider === "google") return typeof rec.nextPageToken === "string" && rec.nextPageToken ? rec.nextPageToken : null;
  if (provider === "nominatim") {
    const limit = Math.min(Math.max(Number(config.limit ?? 20) || 20, 1), 100);
    if (items.length < limit) return null;
    const ids = items.map((i) => i.external_id).filter(Boolean) as string[];
    if (!ids.length) return null;
    const prior = input.cursor ? input.cursor.split(",").filter(Boolean) : [];
    const all = [...new Set([...prior, ...ids])];
    return all.length > prior.length ? all.join(",") : null;
  }
  if (provider === "here") {
    const limit = Math.min(Math.max(Number(config.limit ?? 20) || 20, 1), 100);
    return items.length >= limit ? String((Number(input.cursor ?? 0) || 0) + items.length) : null;
  }
  const links = rec.links as Record<string, unknown> | undefined;
  return typeof links?.next === "string" && links.next ? links.next : null;
}

export interface NormalizedPlace { lat: number; lon: number; label: string; external_id?: string }
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v));
const valid = (p: NormalizedPlace): boolean =>
  Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.lat >= -85 && p.lat <= 85 && p.lon >= -180 && p.lon <= 180;

/** Normalize each provider's native payload into the one place shape. */
export function normalizePlaces(provider: MapProviderKey, payload: unknown): NormalizedPlace[] {
  const rec = (payload ?? {}) as Record<string, unknown>;
  const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Record<string, unknown>[] : []);
  let out: NormalizedPlace[] = [];
  if (provider === "google") {
    out = arr(rec.results).map((r) => {
      const loc = ((r.geometry as Record<string, unknown>)?.location ?? r.location ?? {}) as Record<string, unknown>;
      return { lat: num(loc.lat ?? loc.latitude), lon: num(loc.lng ?? loc.longitude),
        label: String(r.formatted_address ?? r.formattedAddress ?? ""),
        external_id: r.place_id || r.placeId ? String(r.place_id ?? r.placeId) : undefined };
    });
    if (!out.length) out = arr(rec.places).map((r) => {
      const loc = (r.location ?? {}) as Record<string, unknown>;
      const name = ((r.displayName as Record<string, unknown>)?.text ?? r.formattedAddress ?? "") as string;
      return { lat: num(loc.latitude), lon: num(loc.longitude), label: String(name), external_id: r.id ? String(r.id) : undefined };
    });
  } else if (provider === "nominatim") {
    out = (Array.isArray(payload) ? arr(payload) : rec.lat !== undefined ? [rec] : []).map((r) => ({ lat: num(r.lat), lon: num(r.lon), label: String(r.display_name ?? ""), external_id: r.place_id !== undefined ? String(r.place_id) : undefined }));
  } else if (provider === "mapbox") {
    out = arr(rec.features).map((r) => {
      const props = (r.properties ?? {}) as Record<string, unknown>;
      const coords = ((r.geometry as Record<string, unknown>)?.coordinates ?? []) as unknown[];
      return { lat: num(coords[1]), lon: num(coords[0]), label: String(props.full_address ?? props.name ?? ""), external_id: props.mapbox_id ? String(props.mapbox_id) : undefined };
    });
  } else if (provider === "here") {
    out = arr(rec.items).map((r) => {
      const pos = (r.position ?? {}) as Record<string, unknown>;
      const addr = (r.address ?? {}) as Record<string, unknown>;
      return { lat: num(pos.lat), lon: num(pos.lng), label: String(addr.label ?? r.title ?? ""), external_id: r.id ? String(r.id) : undefined };
    });
  }
  return out.filter(valid);
}

export interface NormalizedRoute { found: boolean; distance_m?: number; duration_s?: number; polyline?: string }
export function normalizeRoute(provider: MapProviderKey, payload: unknown): NormalizedRoute {
  const rec = (payload ?? {}) as Record<string, unknown>;
  const first = (v: unknown): Record<string, unknown> => (Array.isArray(v) && v[0] && typeof v[0] === "object" ? v[0] as Record<string, unknown> : {});
  if (provider === "google") {
    const r = first(rec.routes);
    const dur = typeof r.duration === "string" ? Number(r.duration.replace(/s$/, "")) : num(r.duration);
    return r.distanceMeters !== undefined
      ? { found: true, distance_m: num(r.distanceMeters), duration_s: Number.isFinite(dur) ? dur : undefined, polyline: String(((r.polyline as Record<string, unknown>)?.encodedPolyline) ?? "") || undefined }
      : { found: false };
  }
  if (provider === "osrm" || provider === "mapbox") {
    const r = first(rec.routes);
    return r.distance !== undefined ? { found: true, distance_m: num(r.distance), duration_s: num(r.duration), polyline: String(r.geometry ?? "") || undefined } : { found: false };
  }
  if (provider === "here") {
    const route = first(rec.routes);
    const section = first(route.sections);
    const summary = (section.summary ?? {}) as Record<string, unknown>;
    return summary.length !== undefined ? { found: true, distance_m: num(summary.length), duration_s: num(summary.duration), polyline: String(section.polyline ?? "") || undefined } : { found: false };
  }
  return { found: false };
}

/** Custom field mapping: admin maps provider fields onto system fields; unmapped fields are dropped. */
export function applyFieldMapping(record: Record<string, unknown>, mapping: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [target, source] of Object.entries(mapping)) {
    if (source in record) out[target] = record[source];
  }
  return out;
}

export type ConflictPolicy = "manual" | "provider_wins" | "local_wins";
/** Inbound conflict decision for a linked record. Identical values always apply (idempotent). */
export function conflictDecision(policy: ConflictPolicy, local: Record<string, unknown>, incoming: Record<string, unknown>): "apply" | "keep" | "review" {
  const differs = Object.keys(incoming).some((k) => JSON.stringify(local[k]) !== JSON.stringify(incoming[k]));
  if (!differs) return "apply";
  return policy === "provider_wins" ? "apply" : policy === "local_wins" ? "keep" : "review";
}

/** Follow a provider cursor to the end; no fixed page cap (a repeated cursor stops the loop). */
export async function nextPage<T>(fetchPage: (cursor: string | null) => Promise<{ items: T[]; next: string | null }>): Promise<T[]> {
  const all: T[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    const page = await fetchPage(cursor);
    all.push(...page.items);
    if (!page.next || seen.has(page.next)) return all;
    seen.add(page.next);
    cursor = page.next;
  }
}

/** Retry with growing backoff for transient answers; definitive failures go to the DLQ log. */
export function retryDecision(attempt: number, status: number | null): { action: "retry" | "dlq"; delay_ms: number } {
  const transient = status === null || status === 429 || status >= 500;
  if (!transient || attempt >= 3) return { action: "dlq", delay_ms: 0 };
  return { action: "retry", delay_ms: Math.min(250 * 3 ** attempt, 4000) };
}

/** Stable dedupe key for one provider call/event (idempotency + outbox dedupe). */
export function dedupeKey(provider: string, operation: string, subject: string): string {
  return `maps:${provider}:${operation}:${createHash("sha256").update(subject).digest("hex").slice(0, 32)}`;
}
