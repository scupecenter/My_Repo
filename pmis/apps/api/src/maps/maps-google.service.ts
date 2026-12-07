import { Inject, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { ProblemException, problems } from "../common/problem";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { autocompleteQuerySchema, geocodeQuerySchema, placeParamSchema, placeQuerySchema, reverseQuerySchema, routeQuerySchema, tileParamSchema } from "./maps-google.schema";

export type Feature = "geocoding" | "places" | "routes" | "tiles";
type Switch = "geocoding" | "places" | "routing" | "road_tiles" | "satellite";
export interface GoogleCfg {
  enabled: boolean; default_provider: "osm" | "google";
  geocoding: boolean; places: boolean; routing: boolean; road_tiles: boolean; satellite: boolean; street_view: boolean; click_pin: boolean;
  tier: "free" | "paid"; cap_geocoding: number; cap_places: number; cap_routes: number; cap_tiles: number; alert_percent: number; hard_stop: boolean; region: string; persist_usage: boolean;
}
const DEFAULT: GoogleCfg = {
  enabled: false, default_provider: "osm", geocoding: true, places: true, routing: true, road_tiles: true, satellite: true, street_view: true, click_pin: true, tier: "free",
  cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000, cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: "", persist_usage: false,
};
const TIMEOUT_MS = 8000;
const HOSTS = new Set(["maps.googleapis.com", "places.googleapis.com", "routes.googleapis.com", "tile.googleapis.com"]);
const CAP_KEY: Record<Feature, "cap_geocoding" | "cap_places" | "cap_routes" | "cap_tiles"> = { geocoding: "cap_geocoding", places: "cap_places", routes: "cap_routes", tiles: "cap_tiles" };
/** The API key shape of Google (letters, digits, dash, underscore). Anything else is treated as "no key" and never used. */
const KEY_RE = /^[A-Za-z0-9_-]{20,100}$/;

export interface Place { lat: number; lon: number; label: string; place_id?: string }

/**
 * MAPS-GOOGLE-PROVIDER (migration 8900): Google Maps as a second map provider beside the local OpenStreetMap tiles. Everything goes through THIS server: the browser never sees the key and never
 * contacts a Google host, so the page security policy is unchanged. The key is read from the server environment (GOOGLE_MAPS_API_KEY) only: not in the repo, not in the database, not in a response, not in a log.
 * Settings: ui.features section map, key google (switch, features, caps). Fixed hosts, no redirect, a timeout; an answer is trimmed to the few fields the screens use (minimal field masks).
 * Usage is counted per month and feature. With `persist_usage` off (default) the counts live in this process (they restart at zero when the server restarts);
 * with it on (8901) they live in the definer-only table maps_google_usage through maps_usage_add / maps_usage_month and survive a restart. The caps stop calls when "hard stop" is on. Set Google Cloud quotas as the real ceiling.
 */
@Injectable()
export class MapsGoogleService {
  private readonly log = new Logger("maps-google");
  private readonly used = new Map<string, number>();
  private readonly alerted = new Set<string>();
  private readonly sessions = new Map<string, { token: string; until: number }>();

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private key(): string | null {
    const k = (this.config.googleMapsApiKey ?? "").trim();
    return KEY_RE.test(k) ? k : null;
  }
  private month(): string { return new Date().toISOString().slice(0, 7); }

  /** The count of one feature this month: the process map while persist_usage is off, the definer-only table while it is on (8901). */
  private async usedGet(m: string, f: Feature, c: GoogleCfg): Promise<number> {
    if (!c.persist_usage) return this.used.get(`${m}:${f}`) ?? 0;
    const r = await this.db.tx.$queryRaw<{ used: number }[]>(Prisma.sql`SELECT used FROM maps_usage_month(${m}) WHERE feature = ${f}`);
    return r[0]?.used ?? 0;
  }

  /** Add n calls to the count and answer the new count. The persistent path is one atomic upsert. */
  private async usedAdd(m: string, f: Feature, n: number, c: GoogleCfg): Promise<number> {
    if (!c.persist_usage) { const v = (this.used.get(`${m}:${f}`) ?? 0) + n; this.used.set(`${m}:${f}`, v); return v; }
    const r = await this.db.tx.$queryRaw<{ maps_usage_add: number }[]>(Prisma.sql`SELECT maps_usage_add(${m}, ${f}, ${n}) AS maps_usage_add`);
    return r[0]?.maps_usage_add ?? 0;
  }

  async cfg(): Promise<GoogleCfg> {
    const r = await this.db.tx.$queryRaw<{ j: { sections?: { map?: { google?: Partial<GoogleCfg> } } } }[]>(Prisma.sql`SELECT ui_features_json() AS j`);
    return { ...DEFAULT, ...(r[0]?.j?.sections?.map?.google ?? {}) };
  }

  /** GET /maps/google/status: what the screens may offer. No number of usage, no key. */
  async status() {
    const c = await this.cfg();
    const available = c.enabled && this.key() !== null;
    return {
      available, enabled: c.enabled, key_configured: this.key() !== null, default_provider: c.default_provider, region: c.region,
      features: {
        geocoding: available && c.geocoding, places: available && c.places, routing: available && c.routing, road_tiles: available && c.road_tiles,
        satellite: available && c.satellite, street_view: available && c.street_view, click_pin: available && c.click_pin,
      },
    };
  }

  /** GET /maps/google/usage: admin.settings. The count since the server started this month, the caps and the alert state. */
  async usage() {
    await this.access.requireAdmin("admin.settings", "view");
    const c = await this.cfg();
    const m = this.month();
    const out = {} as Record<Feature, { used: number; cap: number; alert: boolean; reached: boolean }>;
    for (const f of ["geocoding", "places", "routes", "tiles"] as Feature[]) {
      const used = await this.usedGet(m, f, c), cap = c[CAP_KEY[f]];
      out[f] = { used, cap, alert: cap > 0 && used * 100 >= cap * c.alert_percent, reached: cap > 0 && used >= cap };
    }
    return { month: m, key_configured: this.key() !== null, tier: c.tier, since: c.persist_usage ? "month_start" : "server_start", persist: c.persist_usage, usage: out };
  }

  /** Gate and count one call. 404 when off or the feature is off, 503 when the key is missing, 429 at a cap with hard stop. */
  private async gate(sw: Switch, f: Feature, n = 1): Promise<{ cfg: GoogleCfg; key: string }> {
    const c = await this.cfg();
    if (!c.enabled || !c[sw]) throw problems.notFound("Google Maps is not switched on for this feature (Settings > Screens > Map).");
    const key = this.key();
    if (!key) throw new ProblemException(503, "internal_error", { detail: "Google Maps has no key on the server (GOOGLE_MAPS_API_KEY)." });
    const id = `${this.month()}:${f}`, used = await this.usedGet(this.month(), f, c), cap = c[CAP_KEY[f]];
    if (cap > 0 && used + n > cap && c.hard_stop) throw new ProblemException(429, "rate_limited", { detail: "The monthly Google Maps cap for this feature is reached.", headers: { "Retry-After": "3600" } });
    await this.usedAdd(this.month(), f, n, c);
    if (cap > 0 && (used + n) * 100 >= cap * c.alert_percent && !this.alerted.has(id)) { this.alerted.add(id); this.log.warn(`Google Maps ${f} usage reached ${c.alert_percent}% of its monthly cap`); }
    return { cfg: c, key };
  }

  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(url);
    if (u.protocol !== "https:" || !HOSTS.has(u.hostname)) throw new ProblemException(502, "internal_error", { detail: "Google Maps could not be reached." });
    try {
      return await fetch(u, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ProblemException(502, "internal_error", { detail: "Google Maps could not be reached." });
    }
  }
  private async json(res: Response, what: string): Promise<unknown> {
    if (res.status !== 200) { this.log.warn(`${what}: Google answered ${res.status}`); throw new ProblemException(502, "internal_error", { detail: "Google Maps did not answer as expected." }); }
    try { return await res.json(); } catch { throw new ProblemException(502, "internal_error", { detail: "Google Maps did not answer as expected." }); }
  }
  private lang(l: string | undefined): string { return l && /^(ar|en)/i.test(l) ? l.slice(0, 2).toLowerCase() : "en"; }

  private geoResults(j: unknown): Place[] {
    const rs = (j as { results?: unknown[] })?.results;
    if (!Array.isArray(rs)) return [];
    const out: Place[] = [];
    for (const r of rs.slice(0, 5) as { formatted_address?: unknown; place_id?: unknown; geometry?: { location?: { lat?: unknown; lng?: unknown } } }[]) {
      const lat = r.geometry?.location?.lat, lon = r.geometry?.location?.lng;
      if (typeof lat === "number" && typeof lon === "number" && typeof r.formatted_address === "string") out.push({ lat, lon, label: r.formatted_address.slice(0, 300), place_id: typeof r.place_id === "string" ? r.place_id : undefined });
    }
    return out;
  }

  /** GET /maps/google/geocode */
  async geocode(raw: unknown, language?: string) {
    const q = parse(geocodeQuerySchema, raw);
    const { cfg, key } = await this.gate("geocoding", "geocoding");
    const p = new URLSearchParams({ address: q.q, key, language: this.lang(language) });
    if (cfg.region) p.set("region", cfg.region.toLowerCase());
    return { results: this.geoResults(await this.json(await this.call(`https://maps.googleapis.com/maps/api/geocode/json?${p}`), "geocode")) };
  }

  /** GET /maps/google/reverse */
  async reverse(raw: unknown, language?: string) {
    const q = parse(reverseQuerySchema, raw);
    const { key } = await this.gate("geocoding", "geocoding");
    const p = new URLSearchParams({ latlng: `${q.lat},${q.lon}`, key, language: this.lang(language) });
    return { results: this.geoResults(await this.json(await this.call(`https://maps.googleapis.com/maps/api/geocode/json?${p}`), "reverse")).slice(0, 1) };
  }

  /** GET /maps/google/places/autocomplete (Places API New; the session token ties the keystrokes to the one details call) */
  async autocomplete(raw: unknown, language?: string) {
    const q = parse(autocompleteQuerySchema, raw);
    const { cfg, key } = await this.gate("places", "places");
    const body: Record<string, unknown> = { input: q.q, languageCode: this.lang(language) };
    if (q.session) body.sessionToken = q.session;
    if (cfg.region) body.regionCode = cfg.region.toUpperCase();
    if (q.lat !== undefined && q.lon !== undefined) body.locationBias = { circle: { center: { latitude: q.lat, longitude: q.lon }, radius: 50000 } };
    const res = await this.call("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key, "x-goog-fieldmask": "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text" }, body: JSON.stringify(body),
    });
    const j = (await this.json(res, "autocomplete")) as { suggestions?: { placePrediction?: { placeId?: unknown; text?: { text?: unknown } } }[] };
    const out: { place_id: string; label: string }[] = [];
    for (const s of (j.suggestions ?? []).slice(0, 8)) {
      const p = s.placePrediction;
      if (p && typeof p.placeId === "string" && typeof p.text?.text === "string") out.push({ place_id: p.placeId, label: p.text.text.slice(0, 300) });
    }
    return { results: out };
  }

  /** GET /maps/google/places/:placeId (minimal field mask: id, name, address, location) */
  async place(rawParam: unknown, rawQuery: unknown, language?: string) {
    const { placeId } = parse(placeParamSchema, rawParam);
    const q = parse(placeQuerySchema, rawQuery);
    const { key } = await this.gate("places", "places");
    const p = new URLSearchParams({ languageCode: this.lang(language) });
    if (q.session) p.set("sessionToken", q.session);
    const res = await this.call(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?${p}`, { headers: { "x-goog-api-key": key, "x-goog-fieldmask": "id,displayName.text,formattedAddress,location" } });
    const j = (await this.json(res, "place")) as { id?: unknown; displayName?: { text?: unknown }; formattedAddress?: unknown; location?: { latitude?: unknown; longitude?: unknown } };
    if (typeof j.location?.latitude !== "number" || typeof j.location?.longitude !== "number") throw new ProblemException(502, "internal_error", { detail: "Google Maps did not answer as expected." });
    const name = typeof j.displayName?.text === "string" ? j.displayName.text : "";
    const addr = typeof j.formattedAddress === "string" ? j.formattedAddress : "";
    return { lat: j.location.latitude, lon: j.location.longitude, label: (name && addr ? `${name}, ${addr}` : name || addr).slice(0, 300), name: name.slice(0, 200), address: addr.slice(0, 300), place_id: placeId };
  }

  /** GET /maps/google/route (Routes API, not the legacy Directions; no traffic = the lowest tier; field mask: distance, duration, polyline) */
  async route(raw: unknown, language?: string) {
    const { points } = parse(routeQuerySchema, raw);
    const { key } = await this.gate("routing", "routes");
    const loc = (p: { lat: number; lon: number }) => ({ location: { latLng: { latitude: p.lat, longitude: p.lon } } });
    const body = {
      origin: loc(points[0]!), destination: loc(points[points.length - 1]!), intermediates: points.slice(1, -1).map(loc),
      travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE", languageCode: this.lang(language), units: "METRIC",
    };
    const res = await this.call("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key, "x-goog-fieldmask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline" }, body: JSON.stringify(body),
    });
    const j = (await this.json(res, "route")) as { routes?: { distanceMeters?: unknown; duration?: unknown; polyline?: { encodedPolyline?: unknown } }[] };
    const r = j.routes?.[0];
    if (!r || typeof r.distanceMeters !== "number" || typeof r.polyline?.encodedPolyline !== "string") return { found: false as const };
    const secs = typeof r.duration === "string" ? parseInt(r.duration, 10) : NaN;
    return { found: true as const, distance_m: r.distanceMeters, duration_s: Number.isFinite(secs) ? secs : null, polyline: r.polyline.encodedPolyline.slice(0, 200000) };
  }

  private async session(layer: "roadmap" | "satellite", key: string, language: string): Promise<string> {
    const id = `${layer}:${language}`, hit = this.sessions.get(id);
    if (hit && hit.until > Date.now() + 60_000) return hit.token;
    const res = await this.call(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mapType: layer, language: language === "ar" ? "ar" : "en-US", region: this.sessionRegion() }),
    });
    const j = (await this.json(res, "tile session")) as { session?: unknown; expiry?: unknown };
    if (typeof j.session !== "string") throw new ProblemException(502, "internal_error", { detail: "Google Maps did not answer as expected." });
    const exp = Number(j.expiry);
    this.sessions.set(id, { token: j.session, until: Number.isFinite(exp) ? exp * 1000 : Date.now() + 3_600_000 });
    return j.session;
  }
  private sessionRegion(): string { return "US"; }

  /** GET /maps/google/tiles/:layer/:z/:x/:y: one picture, passed through with its type; never cached on the server (the terms of the tiles). */
  async tile(rawParam: unknown, language?: string): Promise<{ type: string; data: Buffer }> {
    const t = parse(tileParamSchema, rawParam);
    const { key } = await this.gate(t.layer === "satellite" ? "satellite" : "road_tiles", "tiles");
    const lang = this.lang(language);
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.session(t.layer, key, lang);
      const res = await this.call(`https://tile.googleapis.com/v1/2dtiles/${t.z}/${t.x}/${t.y}?session=${encodeURIComponent(token)}&key=${encodeURIComponent(key)}`);
      if (res.status === 200) {
        const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        if (type !== "image/png" && type !== "image/jpeg") throw new ProblemException(502, "internal_error", { detail: "Google Maps did not answer as expected." });
        return { type, data: Buffer.from(await res.arrayBuffer()) };
      }
      if (res.status === 400 || res.status === 403) { this.sessions.delete(`${t.layer}:${lang}`); continue; }
      this.log.warn(`tile: Google answered ${res.status}`);
      break;
    }
    throw new ProblemException(502, "internal_error", { detail: "Google Maps did not answer as expected." });
  }
}
