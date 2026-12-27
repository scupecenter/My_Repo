import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { RateLimiter } from "../auth/rate-limiter";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { parse } from "../common/zod";
import { ProblemException, problems } from "../common/problem";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbCallService } from "../db/db-call.service";
import { googleRetryDelayMs, shouldRetryGoogle } from "./maps-google-retry";
import { autocompleteQuerySchema, geocodeQuerySchema, mapGoogleKeyPutSchema, mapGoogleKeyTestSchema, placeParamSchema, placeQuerySchema, reverseQuerySchema, routeQuerySchema, tileParamsSchema } from "./maps-google.schema";

type GoogleTileSource = "self_hosted" | "google";
export type GoogleLayer = "roadmap" | "satellite";
type GeocodingProvider = "none" | "google";

interface GoogleBlock {
  enabled: boolean; default_provider: "osm" | "google";
  geocoding: boolean; places: boolean; routing: boolean; road_tiles: boolean; satellite: boolean; street_view: boolean; click_pin: boolean;
  tier: "free" | "paid"; cap_geocoding: number; cap_places: number; cap_routes: number; cap_tiles: number;
  alert_percent: number; hard_stop: boolean; region: string;
}
const GOOGLE_BLOCK_DEFAULT: GoogleBlock = {
  enabled: false, default_provider: "osm", geocoding: false, places: false, routing: false, road_tiles: false, satellite: false,
  street_view: false, click_pin: false, tier: "free", cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000,
  cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: "",
};
type GoogleFeature = "geocoding" | "places" | "routes" | "tiles";

export interface MapGoogleCfg {
  tile_source: GoogleTileSource;
  google_enabled: boolean;
  google_layer: GoogleLayer;
  geocoding_provider: GeocodingProvider;
  google_region: string;
  google?: Partial<GoogleBlock>;
}
const CFG_DEFAULT: MapGoogleCfg = {
  tile_source: "self_hosted",
  google_enabled: false,
  google_layer: "roadmap",
  geocoding_provider: "none",
  google_region: "",
};

/** A Google API key: letters, digits, dash, underscore, 20 to 100 characters. Anything else is "no key" and never used. */
const GOOGLE_KEY_RE = /^[A-Za-z0-9_-]{20,100}$/;
const TIMEOUT_MS = 8000;
const TILE_TIMEOUT_MS = 10_000;
export const GOOGLE_MAPS_USER_AGENT = "Telecom-Site-Delivery-Workspace-maps/1.0 (site planning; non-personal)";
const USER_AGENT = GOOGLE_MAPS_USER_AGENT;
const GOOGLE_HOSTS = new Set(["maps.googleapis.com", "tile.googleapis.com", "places.googleapis.com", "routes.googleapis.com"]);

/** Paid Google calls are bounded twice (the shared database rate limiter, migration 1380):
 * a per-person per-minute rate and a whole-system daily cap, for geocoding and for tiles
 * separately. A refused call answers 429 and never reaches Google. */
export const GOOGLE_RATE_LIMITS = {
  geocodePerMinute: 30,
  geocodePerDay: 5_000,
  tilePerMinute: 600,
  tilePerDay: 100_000,
} as const;

/** The tile-session cache key: layer, region and a fingerprint of the API key.
 * A session minted under one key or region is never reused under another
 * (the raw key itself is never stored in the cache). */
export function googleSessionCacheKey(layer: GoogleLayer, region: string, key: string): string {
  const fingerprint = createHash("sha256").update(key).digest("hex").slice(0, 16);
  return `${layer}|${region.toLowerCase()}|${fingerprint}`;
}

export interface GooglePlace {
  lat: number;
  lon: number;
  label: string;
  place_id?: string;
}
export interface GoogleStatus {
  available: boolean;
  enabled: boolean;
  key_configured: boolean;
  tile_source: GoogleTileSource;
  google_layer: GoogleLayer;
  geocoding: boolean;
  region: string;
  features: { geocoding: boolean; places: boolean; routing: boolean; road_tiles: boolean; satellite: boolean; street_view: boolean; click_pin: boolean };
}
export interface GoogleTile {
  body: Buffer;
  contentType: string;
}

/**
 * Audit gap #11 (migration 9635, contract 0.15.9635): Google Maps as a settings option next to the self-hosted tiles.
 * Everything goes through THIS server: the browser never sees the key and never contacts a Google host, so the page
 * security policy is unchanged. The key is stored encrypted in the database (map_google_key, AES-256-GCM envelope
 * under TOTP_ENC_KEY, the same envelope as the outbound secrets) and is never returned by any endpoint.
 * Settings: ui.features section map (tile_source, google_enabled, google_layer, geocoding_provider, google_region).
 * Fixed hosts, no redirects, a timeout; answers are trimmed to the few fields the screens use. The paid
 * doors (geocoding, places, routes, tiles) need a map-using module (sites or dashboard view, or the
 * map settings admin) and are bounded by GOOGLE_RATE_LIMITS and by the monthly caps of the google
 * block (migrations 8900/9446: the count is kept in maps_google_usage, so a restart keeps it; the
 * hard stop refuses at the cap and a refused call is not counted).
 */
@Injectable()
export class MapsGoogleService {
  private readonly log = new Logger("maps-google");
  /** The Map Tiles API session token per layer + region + key fingerprint (a session lasts about two weeks; created on first use). */
  private readonly sessions = new Map<string, { token: string; until: number }>();

  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
    private readonly limiter: RateLimiter,
    private readonly stepUp: StepUpService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, "internal_error", { detail: "The encryption key is not configured." });
    return k;
  }

  private async one<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    return this.dbCall.call<T>(auth, sql);
  }

  /** The map section of ui.features, with the seed filling what was never saved. */
  async cfg(auth: AuthContext): Promise<MapGoogleCfg> {
    const j = await this.one<{ sections?: { map?: Partial<MapGoogleCfg> } }>(auth, Prisma.sql`SELECT ui_features_json() AS r`);
    return { ...CFG_DEFAULT, ...(j.sections?.map ?? {}) };
  }

  private async keyConfigured(auth: AuthContext): Promise<boolean> {
    const j = await this.one<{ key_configured?: boolean }>(auth, Prisma.sql`SELECT map_google_key_json() AS r`);
    return j.key_configured === true;
  }

  /** Whether a key is stored, and the version of that state (the If-Match value for the write door). Never the key. */
  private async keyState(auth: AuthContext): Promise<{ key_configured: boolean; version: number }> {
    const j = await this.one<{ key_configured?: boolean; version?: number }>(auth, Prisma.sql`SELECT map_google_key_json() AS r`);
    return { key_configured: j.key_configured === true, version: typeof j.version === "number" ? j.version : 0 };
  }

  /** The encrypted key, decrypted in memory (server-side only). Null when no key was ever saved. */
  private async secret(auth: AuthContext): Promise<string | null> {
    // coalesce: DbCallService refuses a NULL result (500); no key is '' here, never an error.
    const enc = await this.dbCall.call<string>(auth, Prisma.sql`SELECT coalesce(map_google_key_secret(), '') AS r`);
    if (!enc) return null;
    try {
      return decryptSecret(this.encKey(), "map-google", enc).toString("utf8");
    } catch {
      this.log.warn("the stored Google Maps key does not decrypt");
      return null;
    }
  }

  /** GET /maps/google/status: what the screens may offer. No key, no usage numbers. */
  /** The google block of the map section (caps and feature switches), seed defaults filling what was never saved. */
  private block(c: MapGoogleCfg): GoogleBlock {
    return { ...GOOGLE_BLOCK_DEFAULT, ...(c.google ?? {}) };
  }

  /** PLAN14-08 one region priority for every consumer: the map section google_region
   * wins, the google block region is the fallback; status, geocoding, places and
   * tiles all read this same effective region. */
  private region(c: MapGoogleCfg): string {
    return c.google_region || this.block(c).region;
  }

  async status(auth: AuthContext): Promise<GoogleStatus> {
    const c = await this.cfg(auth);
    const key = await this.keyConfigured(auth);
    const g = this.block(c);
    // PLAN14-08: available/geocoding respect the google block gate too, like features.*
    // and the paid doors; the legacy fields never claim more than the doors allow.
    const available = c.google_enabled && g.enabled && key;
    const on = available;
    return {
      available,
      enabled: c.google_enabled,
      key_configured: key,
      tile_source: c.tile_source,
      google_layer: c.google_layer,
      geocoding: on && g.geocoding && c.geocoding_provider === "google",
      region: this.region(c),
      features: {
        geocoding: on && g.geocoding && c.geocoding_provider === "google",
        places: on && g.places,
        routing: on && g.routing,
        road_tiles: on && g.road_tiles && c.tile_source === "google" && c.google_layer === "roadmap",
        satellite: on && g.satellite && c.tile_source === "google" && c.google_layer === "satellite",
        street_view: on && g.street_view,
        click_pin: on && g.click_pin,
      },
    };
  }

  /** GET /maps/google/usage (admin.settings view): this month's count of each feature against its cap. */
  async usage(auth: AuthContext) {
    await this.access.requireAdmin("admin.settings", "view");
    const c = await this.cfg(auth);
    const g = this.block(c);
    const month = new Date().toISOString().slice(0, 7);
    const counts = await this.one<Partial<Record<GoogleFeature, number>>>(auth, Prisma.sql`SELECT maps_google_usage_get(${month}) AS r`);
    const caps: Record<GoogleFeature, number> = { geocoding: g.cap_geocoding, places: g.cap_places, routes: g.cap_routes, tiles: g.cap_tiles };
    const usage = {} as Record<GoogleFeature, { used: number; cap: number; alert: boolean; reached: boolean }>;
    for (const f of ["geocoding", "places", "routes", "tiles"] as GoogleFeature[]) {
      const used = Number(counts[f] ?? 0), cap = caps[f];
      usage[f] = { used, cap, alert: cap > 0 && used * 100 >= cap * g.alert_percent, reached: cap > 0 && used >= cap };
    }
    return { month, key_configured: await this.keyConfigured(auth), tier: g.tier, since: "month_start" as const, usage };
  }

  /** GET /settings/map-google-key (admin.settings view): only whether a key is stored, and its version. Never the key. */
  async keyJson(auth: AuthContext): Promise<{ key_configured: boolean; version: number }> {
    await this.access.requireAdmin("admin.settings", "view");
    return this.keyState(auth);
  }

  /** PUT /settings/map-google-key: save a new key, or remove it. System Admin only (a delegate of admin.settings
   * is refused), with a fresh step-up, a reason and If-Match on the version last read; the database door
   * (admin_set_map_google_key) repeats all three checks. Never returns the key. */
  async saveKey(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ key_configured: boolean; version: number }> {
    const b = parse(mapGoogleKeyPutSchema, raw);
    const version = parseIfMatch(ifMatch);
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin saves the Google Maps key." });
    }
    await this.stepUp.require(auth);
    if (b.clear === true && b.key) {
      throw problems.validation([{ path: "/key", code: "invalid", message: "Save a key, or clear it, not both." }]);
    }
    if (b.clear === true) {
      const cleared = await this.one<{ key_configured: boolean; version: number }>(
        auth, Prisma.sql`SELECT admin_set_map_google_key(NULL::text, TRUE, ${b.reason}::text, ${version}::int) AS r`,
      );
      this.sessions.clear();
      return cleared;
    }
    if (!b.key || !GOOGLE_KEY_RE.test(b.key)) {
      throw problems.validation([{ path: "/key", code: "invalid", message: "A Google Maps API key." }]);
    }
    // A stale If-Match is refused before the billed proof below: the proof
    // spends against the monthly caps, so it must never run for a save the
    // database door would refuse on version alone. The door repeats the check.
    if (version !== null && version !== (await this.keyState(auth)).version) {
      throw new ProblemException(412, "precondition_failed", { detail: "The resource changed since you read it. Reload and try again." });
    }
    // Point 26 (test-before-activation): a key is stored only after Google has
    // accepted it for every configured service, so Google can never be switched
    // on with an unproven key. The test counts against the monthly caps like
    // any paid call; a refused key saves nothing and the stored key is untouched.
    const proof = await this.testKey(auth, { key: b.key });
    if (!proof.ok) {
      throw problems.validation([{ path: "/key", code: "connection_failed", message: proof.detail }],
        "The Google Maps key was not saved: the connection test failed, so nothing was stored.");
    }
    const enc = encryptSecret(this.encKey(), "map-google", Buffer.from(b.key, "utf8"));
    const saved = await this.one<{ key_configured: boolean; version: number }>(
      auth, Prisma.sql`SELECT admin_set_map_google_key(${enc}::text, FALSE, ${b.reason}::text, ${version}::int) AS r`,
    );
    this.sessions.clear();
    return saved;
  }

  /**
   * POST /settings/map-google-key/test: one real call to EACH configured Google
   * service (Geocoding, Places, Routes, Map Tiles) with the entered key, or the
   * stored sealed key when none is entered, so the admin proves every service
   * the settings will use before saving or enabling Google; a key that works
   * for Geocoding alone does not prove Places, Routes or Tiles, whose APIs are
   * enabled separately in Google Cloud. A service counts as configured by its
   * feature switch plus its provider choice (geocoding_provider for Geocoding,
   * tile_source and the chosen layer for Tiles); the master switches do not
   * hide a service from the test, so it can run before activation. When no
   * service is configured yet, Geocoding alone proves the key itself. System
   * Admin only with a fresh step-up; each call is counted against its own
   * monthly counter like any paid call, a refused or failed service is
   * reported by name and never falls back to another service or provider, and
   * the key is never returned, logged or put in an error text.
   */
  async testKey(auth: AuthContext, raw: unknown): Promise<{ ok: boolean; detail: string }> {
    const b = parse(mapGoogleKeyTestSchema, raw ?? {});
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin tests the Google Maps key." });
    }
    await this.stepUp.require(auth);
    const key = b.key ?? (await this.secret(auth));
    if (!key || !GOOGLE_KEY_RE.test(key)) {
      return { ok: false, detail: "No key to test: enter a key, or save one first." };
    }
    const c = await this.cfg(auth);
    const g = this.block(c);
    const region = this.region(c).toLowerCase();
    const checks: { feature: GoogleFeature; label: string; kind: "geocode" | "tile"; run: () => Promise<boolean> }[] = [];
    const geocodingCheck = {
      feature: "geocoding" as GoogleFeature, label: "Geocoding", kind: "geocode" as const,
      run: async () => {
        const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
        url.searchParams.set("latlng", "0,0");
        url.searchParams.set("key", key);
        const r = await this.googleGet(url.toString(), {}, () => this.spend(auth, "geocode", c, "geocoding"));
        if ("error" in r) return false;
        const status = typeof r.json.status === "string" ? r.json.status : "";
        return r.status === 200 && (status === "OK" || status === "ZERO_RESULTS");
      },
    };
    if (g.geocoding && c.geocoding_provider === "google") checks.push(geocodingCheck);
    if (g.places) {
      checks.push({ feature: "places", label: "Places", kind: "geocode", run: async () => {
        const body: Record<string, unknown> = { input: "Tripoli", sessionToken: randomUUID() };
        if (region) body.includedRegionCodes = [region];
        const r = await this.googlePost("https://places.googleapis.com/v1/places:autocomplete", key, "suggestions.placePrediction.placeId,suggestions.placePrediction.text", body);
        return !("error" in r) && r.status === 200;
      } });
    }
    if (g.routing) {
      checks.push({ feature: "routes", label: "Routes", kind: "geocode", run: async () => {
        const waypoint = (lat: number, lon: number) => ({ location: { latLng: { latitude: lat, longitude: lon } } });
        const body = { origin: waypoint(32.9, 13.2), destination: waypoint(32.91, 13.21), travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE" };
        const r = await this.googlePost("https://routes.googleapis.com/directions/v2:computeRoutes", key, "routes.distanceMeters,routes.duration", body);
        return !("error" in r) && r.status === 200;
      } });
    }
    if (c.tile_source === "google" && (c.google_layer === "roadmap" ? g.road_tiles : g.satellite)) {
      // A fresh session, never the cached one: the test must prove this key now.
      checks.push({ feature: "tiles", label: "Tiles", kind: "tile", run: async () => (await this.createTileSession(c.google_layer, key, this.region(c))) !== null });
    }
    if (checks.length === 0) checks.push(geocodingCheck);
    const parts: string[] = [];
    let ok = true;
    for (const check of checks) {
      let passed: boolean;
      try {
        await this.spend(auth, check.kind, c, check.feature);
        passed = await check.run();
      } catch (e) {
        if (!(e instanceof ProblemException)) throw e;
        passed = false;
      }
      if (!passed) ok = false;
      parts.push(`${check.label}: ${passed ? "ok" : "failed"}`);
    }
    const detail = ok
      ? `Connected: Google accepted the key for every configured service (${parts.join(", ")}).`
      : `Google did not accept the key for every configured service (${parts.join(", ")}). Check the key, enable each failed API in Google Cloud, allow this server in the key restrictions, and check the monthly caps and quota.`;
    return { ok, detail };
  }

  /** One call to a fixed Google host: https only, no redirects, a timeout, the key never in a log or an error text. */
  private async googleCall(method: "GET" | "POST", url: string, headers: Record<string, string>, body?: unknown, onRetry?: () => Promise<void>): Promise<{ status: number; json: Record<string, unknown> } | { error: string }> {
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      return { error: "bad url" };
    }
    if (!GOOGLE_HOSTS.has(host)) return { error: "fixed hosts only" };
    // Point 46: bounded retry of a read on 429/5xx/network (maps-google-retry);
    // a billed POST is never retried. A retried read is a new billed Google
    // call, so onRetry spends against the rate and monthly caps again before
    // it runs; if the caps refuse, the first answer stands and no retry runs.
    // Each attempt keeps the same timeout, fixed host and manual redirects;
    // the key stays out of logs and errors.
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          method,
          headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...headers },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          redirect: "manual",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        let json: Record<string, unknown> = {};
        try {
          const j = (await res.json()) as unknown;
          if (j && typeof j === "object") json = j as Record<string, unknown>;
        } catch {
          json = {};
        }
        if (shouldRetryGoogle(method, res.status, attempt)) {
          try { await onRetry?.(); } catch { return { status: res.status, json }; }
          await new Promise((r) => setTimeout(r, googleRetryDelayMs(attempt)));
          continue;
        }
        return { status: res.status, json };
      } catch (e) {
        if (shouldRetryGoogle(method, null, attempt)) {
          try { await onRetry?.(); } catch { return { error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed" }; }
          await new Promise((r) => setTimeout(r, googleRetryDelayMs(attempt)));
          continue;
        }
        return { error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed" };
      }
    }
  }

  private googleGet(url: string, extraHeaders: Record<string, string> = {}, onRetry?: () => Promise<void>) {
    return this.googleCall("GET", url, extraHeaders, undefined, onRetry);
  }

  /** One POST to a fixed Google host (Places/Routes): the key in a header only. */
  private googlePost(url: string, key: string, fieldMask: string, body: unknown) {
    return this.googleCall("POST", url, { "Content-Type": "application/json", "x-goog-api-key": key, "x-goog-fieldmask": fieldMask }, body);
  }

  private googleFail(): ProblemException {
    return new ProblemException(502, "internal_error", { detail: "Google Maps did not answer." });
  }

  /** The paid doors are for people who use the map: sites or dashboard view,
   * or the admin who runs the map settings (the lookup box there). Any other
   * signed-in account answers 403 and spends nothing. */
  private async requireMapUse(auth: AuthContext): Promise<void> {
    if (await this.access.hasGrant(auth, "sites", "view")) return;
    if (await this.access.hasGrant(auth, "dashboard", "view")) return;
    if (await this.access.isAdmin("admin.settings", "view")) return;
    throw new ProblemException(403, "module_forbidden", { detail: "You cannot use sites or dashboard." });
  }

  /** One paid call against the per-person minute rate, the daily cap and the monthly cap of its feature
   * (9446: counted in the database under a row lock; at the cap with the hard stop on, refused and not counted). */
  private async spend(auth: AuthContext, kind: "geocode" | "tile", c?: MapGoogleCfg, feature?: GoogleFeature): Promise<void> {
    const perMinute = kind === "geocode" ? GOOGLE_RATE_LIMITS.geocodePerMinute : GOOGLE_RATE_LIMITS.tilePerMinute;
    const perDay = kind === "geocode" ? GOOGLE_RATE_LIMITS.geocodePerDay : GOOGLE_RATE_LIMITS.tilePerDay;
    const waitMinute = await this.limiter.hit(`maps-google:${kind}:user:${auth.user.id}`, perMinute, 60_000);
    if (waitMinute > 0) throw problems.rateLimited(waitMinute);
    const waitDay = await this.limiter.hit(`maps-google:${kind}:global:day`, perDay, 86_400_000);
    if (waitDay > 0) throw problems.rateLimited(waitDay);
    if (c && feature) {
      const g = this.block(c);
      const cap = feature === "geocoding" ? g.cap_geocoding : feature === "places" ? g.cap_places : feature === "routes" ? g.cap_routes : g.cap_tiles;
      const month = new Date().toISOString().slice(0, 7);
      const u = await this.one<{ allowed: boolean; used: number; alert_now: boolean }>(
        auth, Prisma.sql`SELECT maps_google_usage_add(${month}, ${feature}, 1, ${cap}::bigint, ${g.hard_stop}::boolean, ${g.alert_percent}::int) AS r`,
      );
      if (!u.allowed) throw new ProblemException(429, "rate_limited", { detail: "The monthly Google Maps cap for this feature is reached.", headers: { "Retry-After": "3600" } });
      if (u.alert_now) this.log.warn(`Google Maps ${feature} usage reached ${g.alert_percent}% of its monthly cap`);
    }
  }

  /** The paid doors share one gate: map use, Google on, the feature on, a stored key. 404 while off, nothing spent. */
  private async gate(auth: AuthContext, feature: "geocoding" | "places" | "routing"): Promise<{ c: MapGoogleCfg; key: string }> {
    await this.requireMapUse(auth);
    const c = await this.cfg(auth);
    const g = this.block(c);
    if (!c.google_enabled || !g.enabled || !g[feature] || (feature === "geocoding" && c.geocoding_provider !== "google")) {
      throw problems.notFound("Google Maps is not switched on for this feature (Settings > Screens > Map).");
    }
    const key = await this.secret(auth);
    if (!key || !GOOGLE_KEY_RE.test(key)) throw problems.notFound("Google Maps has no key.");
    return { c, key };
  }

  /** One counted Geocoding call behind the shared gate; returns the raw result records. 404 while off or keyless, 502 when Google does not answer. */
  private async geocodingRecords(auth: AuthContext, params: Record<string, string>, withRegion: boolean): Promise<Record<string, unknown>[]> {
    const { c, key } = await this.gate(auth, "geocoding");
    await this.spend(auth, "geocode", c, "geocoding");
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    url.searchParams.set("key", key);
    const region = this.region(c); if (withRegion && region) url.searchParams.set("region", region.toLowerCase());
    const r = await this.googleGet(url.toString(), {}, () => this.spend(auth, "geocode", c, "geocoding"));
    if ("error" in r || r.status !== 200) throw this.googleFail();
    const results = Array.isArray(r.json.results) ? r.json.results : [];
    return results.filter((item): item is Record<string, unknown> => !!item && typeof item === "object").slice(0, 5);
  }

  /** GET /maps/google/geocode?q=... : address -> coordinates, through the server. 404 when Google is off or has no key. */
  async geocode(auth: AuthContext, raw: unknown): Promise<{ results: GooglePlace[] }> {
    const { q } = parse(geocodeQuerySchema, raw);
    const out: GooglePlace[] = [];
    for (const rec of await this.geocodingRecords(auth, { address: q }, true)) {
      const loc = (rec.geometry as Record<string, unknown> | undefined)?.location as Record<string, unknown> | undefined;
      const lat = typeof loc?.lat === "number" ? loc.lat : Number.NaN;
      const lon = typeof loc?.lng === "number" ? loc.lng : Number.NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -85 || lat > 85 || lon < -180 || lon > 180) continue;
      out.push({
        lat,
        lon,
        label: typeof rec.formatted_address === "string" ? rec.formatted_address : q,
        place_id: typeof rec.place_id === "string" ? rec.place_id : undefined,
      });
    }
    return { results: out };
  }

  /** GET /maps/google/reverse?lat&lon : point -> address, through the server. Counted as geocoding. */
  async reverse(auth: AuthContext, raw: unknown): Promise<{ results: GooglePlace[] }> {
    const { lat, lon } = parse(reverseQuerySchema, raw);
    const records = await this.geocodingRecords(auth, { latlng: `${lat},${lon}` }, false);
    return {
      results: records.map((rec) => ({
        lat, lon,
        label: typeof rec.formatted_address === "string" ? rec.formatted_address : `${lat}, ${lon}`,
        place_id: typeof rec.place_id === "string" ? rec.place_id : undefined,
      })),
    };
  }

  /** GET /maps/google/places/autocomplete?q&session : place suggestions (Places API New, one billed session per search). */
  async autocomplete(auth: AuthContext, raw: unknown): Promise<{ results: { place_id: string; label: string }[] }> {
    const q = parse(autocompleteQuerySchema, raw);
    const { c, key } = await this.gate(auth, "places");
    await this.spend(auth, "geocode", c, "places");
    const body: Record<string, unknown> = { input: q.q, sessionToken: q.session };
    const region = this.region(c); if (region) body.includedRegionCodes = [region.toLowerCase()];
    if (q.lat !== undefined && q.lon !== undefined) body.locationBias = { circle: { center: { latitude: q.lat, longitude: q.lon }, radius: 50000 } };
    const r = await this.googlePost("https://places.googleapis.com/v1/places:autocomplete", key, "suggestions.placePrediction.placeId,suggestions.placePrediction.text", body);
    if ("error" in r || r.status !== 200) throw this.googleFail();
    const suggestions = Array.isArray(r.json.suggestions) ? r.json.suggestions : [];
    const out: { place_id: string; label: string }[] = [];
    for (const s of suggestions.slice(0, 5)) {
      const pred = (s as Record<string, unknown> | null)?.placePrediction as Record<string, unknown> | undefined;
      const text = pred?.text as Record<string, unknown> | undefined;
      if (typeof pred?.placeId === "string" && typeof text?.text === "string") out.push({ place_id: pred.placeId, label: text.text });
    }
    return { results: out };
  }

  /** GET /maps/google/places/:id?session : one place, trimmed to name, address and position. */
  async place(auth: AuthContext, rawParams: unknown, rawQuery: unknown): Promise<GooglePlace & { name?: string }> {
    const { id } = parse(placeParamSchema, rawParams);
    const { session } = parse(placeQuerySchema, rawQuery);
    const { c, key } = await this.gate(auth, "places");
    await this.spend(auth, "geocode", c, "places");
    const url = new URL(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`);
    url.searchParams.set("sessionToken", session);
    const r = await this.googleGet(url.toString(), { "x-goog-api-key": key, "x-goog-fieldmask": "id,displayName.text,formattedAddress,location" }, () => this.spend(auth, "geocode", c, "places"));
    if ("error" in r || r.status !== 200) throw this.googleFail();
    const loc = r.json.location as Record<string, unknown> | undefined;
    const name = (r.json.displayName as Record<string, unknown> | undefined)?.text;
    const lat = typeof loc?.latitude === "number" ? loc.latitude : Number.NaN;
    const lon = typeof loc?.longitude === "number" ? loc.longitude : Number.NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw this.googleFail();
    return { lat, lon, label: typeof r.json.formattedAddress === "string" ? r.json.formattedAddress : (typeof name === "string" ? name : id), place_id: id, name: typeof name === "string" ? name : undefined };
  }

  /** GET /maps/google/route?points=lat,lon;... : road distance, time and line (Routes API, no live traffic). */
  async route(auth: AuthContext, raw: unknown): Promise<{ found: boolean; distance_m?: number; duration_s?: number; polyline?: string }> {
    const { points } = parse(routeQuerySchema, raw);
    const pts = points.split(";").map((part) => { const [lat, lon] = part.split(",").map(Number); return { lat: lat!, lon: lon! }; });
    const { c, key } = await this.gate(auth, "routing");
    await this.spend(auth, "geocode", c, "routes");
    const waypoint = (p: { lat: number; lon: number }) => ({ location: { latLng: { latitude: p.lat, longitude: p.lon } } });
    const body = {
      origin: waypoint(pts[0]!), destination: waypoint(pts[pts.length - 1]!),
      intermediates: pts.slice(1, -1).map(waypoint),
      travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE",
    };
    const r = await this.googlePost("https://routes.googleapis.com/directions/v2:computeRoutes", key, "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline", body);
    if ("error" in r || r.status !== 200) throw this.googleFail();
    const routes = Array.isArray(r.json.routes) ? r.json.routes : [];
    const first = routes[0] as Record<string, unknown> | undefined;
    if (!first) return { found: false };
    const duration = typeof first.duration === "string" ? Number(first.duration.replace(/s$/, "")) : Number.NaN;
    const polyline = (first.polyline as Record<string, unknown> | undefined)?.encodedPolyline;
    return {
      found: true,
      distance_m: typeof first.distanceMeters === "number" ? first.distanceMeters : undefined,
      duration_s: Number.isFinite(duration) ? duration : undefined,
      polyline: typeof polyline === "string" ? polyline : undefined,
    };
  }

  /** One fresh Map Tiles API session for a layer + region + key, or null when Google refuses. */
  private async createTileSession(layer: GoogleLayer, key: string, region: string): Promise<{ session: string; expiry?: unknown } | null> {
    const url = new URL("https://tile.googleapis.com/v1/createSession");
    url.searchParams.set("key", key);
    try {
      const res = await fetch(url.toString(), {
        method: "POST",
        headers: { "User-Agent": USER_AGENT, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ mapType: layer, language: "en", ...(region ? { region } : {}) }),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status !== 200) return null;
      const j = (await res.json()) as { session?: unknown; expiry?: unknown };
      return typeof j.session === "string" && j.session ? { session: j.session, expiry: j.expiry } : null;
    } catch {
      return null;
    }
  }

  /** The Map Tiles API session for one layer + region + key, created once and kept until shortly before it expires. */
  private async sessionFor(layer: GoogleLayer, key: string, region: string): Promise<string | null> {
    const now = Date.now();
    const cacheKey = googleSessionCacheKey(layer, region, key);
    const kept = this.sessions.get(cacheKey);
    if (kept && kept.until > now) return kept.token;
    const created = await this.createTileSession(layer, key, region);
    if (!created) return null;
    const until = typeof created.expiry === "string" ? Date.parse(created.expiry) - 60_000 : now + 60 * 60_000;
    this.sessions.set(cacheKey, { token: created.session, until: Number.isFinite(until) ? until : now + 60 * 60_000 });
    return created.session;
  }

  /** GET /maps/google/tiles/:layer/:z/:x/:y : one tile picture, passed through the server. 404 when Google tiles are off. */
  async tile(auth: AuthContext, raw: unknown): Promise<GoogleTile> {
    const p = parse(tileParamsSchema, raw);
    await this.requireMapUse(auth);
    const c = await this.cfg(auth);
    if (!c.google_enabled || !this.block(c).enabled || c.tile_source !== "google" || !(p.layer === "roadmap" ? this.block(c).road_tiles : this.block(c).satellite)) {
      throw problems.notFound("Google tiles are off.");
    }
    // The layer is the admin's setting, never the caller's choice: a request for the other layer is
    // refused before any key is read or any paid call is spent.
    if (p.layer !== c.google_layer) {
      throw problems.notFound("Google tiles are off for that layer.");
    }
    const key = await this.secret(auth);
    if (!key || !GOOGLE_KEY_RE.test(key)) throw problems.notFound("Google Maps has no key.");
    await this.spend(auth, "tile", c, "tiles");
    const fetchTile = async (session: string): Promise<{ status: number; body: Buffer; contentType: string } | null> => {
      const url = new URL(`https://tile.googleapis.com/v1/2dtiles/${p.z}/${p.x}/${p.y}`);
      url.searchParams.set("session", session);
      url.searchParams.set("key", key);
      try {
        const res = await fetch(url.toString(), {
          method: "GET",
          headers: { "User-Agent": USER_AGENT, Accept: "image/*" },
          redirect: "manual",
          signal: AbortSignal.timeout(TILE_TIMEOUT_MS),
        });
        if (res.status === 401 || res.status === 403) return null;
        if (res.status !== 200) throw this.googleFail();
        const buf = Buffer.from(await res.arrayBuffer());
        return { status: res.status, body: buf, contentType: res.headers.get("content-type") ?? "image/png" };
      } catch (e) {
        if (e instanceof ProblemException) throw e;
        throw this.googleFail();
      }
    };
    let session = await this.sessionFor(p.layer, key, this.region(c));
    if (!session) throw this.googleFail();
    let tile = await fetchTile(session);
    if (tile === null) {
      // The session went stale: drop it, make one fresh session, try once more.
      this.sessions.delete(googleSessionCacheKey(p.layer, this.region(c), key));
      session = await this.sessionFor(p.layer, key, this.region(c));
      if (!session) throw this.googleFail();
      tile = await fetchTile(session);
      if (tile === null) throw this.googleFail();
    }
    return { body: tile.body, contentType: tile.contentType };
  }
}
