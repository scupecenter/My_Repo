import { createHash } from "node:crypto";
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
import { geocodeQuerySchema, mapGoogleKeyPutSchema, tileParamsSchema } from "./maps-google.schema";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import { activationValid, providerFingerprint, secretHashOf } from "./maps-providers";

type GoogleTileSource = "self_hosted" | "google";
export type GoogleLayer = "roadmap" | "satellite";
type GeocodingProvider = "none" | "google";

export interface MapGoogleCfg {
  tile_source: GoogleTileSource;
  google_enabled: boolean;
  google_layer: GoogleLayer;
  geocoding_provider: GeocodingProvider;
  google_region: string;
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
const GOOGLE_HOSTS = new Set(["geocode.googleapis.com", "tile.googleapis.com"]);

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
 * doors (geocoding, tiles) need a map-using module (sites or dashboard view, or the map settings
 * admin) and are bounded by GOOGLE_RATE_LIMITS; the monthly usage counters live in the open Google
 * Maps usage work (SEC-3453).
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
    const ui = { ...CFG_DEFAULT, ...(j.sections?.map ?? {}) };
    const c = await this.central(auth);
    const features = (c.config.features ?? {}) as Record<string, unknown>;
    return {
      ...ui,
      google_enabled: c.active,
      google_layer: c.config.layer === "satellite" ? "satellite" : "roadmap",
      google_region: typeof c.config.region === "string" ? c.config.region : ui.google_region,
      geocoding_provider: c.active && features.geocoding !== false ? "google" : "none",
      tile_source: ui.tile_source === "google" && c.active && features.tiles !== false ? "google" : ui.tile_source,
    };
  }

  /** Central Google provider state (intfw_connections google_maps): the one
   * config/secret/test/fingerprint/activation the old door now rides. */
  private async central(auth: AuthContext): Promise<{
    enabled: boolean; active: boolean; has_secret: boolean; version: number;
    config: Record<string, unknown>; field_mapping: Record<string, string>;
    conflict_policy: string; fingerprint: string; test_status: string | null;
    test_fingerprint: string | null; tested_at: string | null; exists: boolean;
  }> {
    const j = await this.one<Record<string, unknown>>(auth, Prisma.sql`SELECT maps_provider_json('google'::text) AS r`);
    const state = {
      enabled: j.enabled === true, has_secret: j.has_secret === true,
      version: typeof j.version === "number" ? j.version : 0,
      config: (j.config ?? {}) as Record<string, unknown>,
      field_mapping: (j.field_mapping ?? {}) as Record<string, string>,
      conflict_policy: String(j.conflict_policy ?? "manual"),
      fingerprint: String(j.fingerprint ?? ""),
      test_status: (j.test_status as string | null) ?? null,
      test_fingerprint: (j.test_fingerprint as string | null) ?? null,
      tested_at: (j.tested_at as string | null) ?? null,
      exists: j.exists === true,
    };
    return { ...state, active: activationValid(state) };
  }

  private async keyConfigured(auth: AuthContext): Promise<boolean> {
    return (await this.central(auth)).has_secret;
  }

  /** Whether a key is stored, and the version of that state (the If-Match value for the write door). Never the key. */
  private async keyState(auth: AuthContext): Promise<{ key_configured: boolean; version: number }> {
    const c = await this.central(auth);
    return { key_configured: c.has_secret, version: c.version };
  }

  /** The encrypted key, decrypted in memory (server-side only). Null when no key was ever saved. */
  private async secret(auth: AuthContext): Promise<string | null> {
    const enc = await this.dbCall.call<string>(auth, Prisma.sql`SELECT coalesce(maps_provider_secret('google'::text), '') AS r`);
    if (!enc) return null;
    for (const aad of ["google_maps", "maps-google", "map-google"]) {
      try { return decryptSecret(this.encKey(), aad, enc).toString("utf8"); } catch { /* next */ }
    }
    this.log.warn("the stored Google Maps key does not decrypt");
    return null;
  }

  /** GET /maps/google/status: what the screens may offer. No key, no usage numbers. */
  async status(auth: AuthContext): Promise<GoogleStatus> {
    const c = await this.cfg(auth);
    const key = await this.keyConfigured(auth);
    const available = c.google_enabled && key;
    return {
      available,
      enabled: c.google_enabled,
      key_configured: key,
      tile_source: c.tile_source,
      google_layer: c.google_layer,
      geocoding: available && c.geocoding_provider === "google",
      region: c.google_region,
    };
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
    if (b.clear !== true && (!b.key || !GOOGLE_KEY_RE.test(b.key))) {
      throw problems.validation([{ path: "/key", code: "invalid", message: "A Google Maps API key." }]);
    }
    const c = await this.central(auth);
    const config = Object.keys(c.config).length ? c.config
      : { region: "", language: "ar", layer: "roadmap", features: { geocoding: true, places: true, routing: true, tiles: true } };
    const nextSecret = b.clear === true ? "" : b.key!;
    const fingerprint = providerFingerprint("google",
      { config, field_mapping: c.field_mapping, conflict_policy: c.conflict_policy },
      secretHashOf(nextSecret));
    const enc = b.clear === true ? null
      : encryptSecret(this.encKey(), "google_maps", Buffer.from(b.key!, "utf8"));
    const saved = await this.one<{ has_secret?: boolean; version?: number }>(auth,
      Prisma.sql`SELECT maps_provider_save('google'::text, ${JSON.stringify(config)}::jsonb,
        ${enc}::text, ${b.clear === true}::boolean, ${JSON.stringify(c.field_mapping)}::jsonb,
        ${c.conflict_policy}::text, ${fingerprint}::text, ${b.reason}::text,
        ${c.exists ? version : null}::int) AS r`);
    this.sessions.clear();
    return { key_configured: saved.has_secret === true, version: saved.version ?? 0 };
  }

  /** One pinned-https call to a fixed Google host. The key travels in the X-Goog-Api-Key
   * header only, never in the query string, a log or an error text. Redirects are refused. */
  private async googleCall(method: "GET" | "POST", url: string, key: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<{ status: number; body: Buffer; json: Record<string, unknown>; contentType: string } | { error: string }> {
    let host: string;
    try { host = new URL(url).hostname; } catch { return { error: "bad url" }; }
    if (!GOOGLE_HOSTS.has(host)) return { error: "fixed hosts only" };
    try {
      const resolved = await resolveWebhookUrl(url);
      if ("error" in resolved) return { error: resolved.error };
      const r = await requestPinnedHttpsBody(resolved.target, {
        method,
        headers: { "User-Agent": USER_AGENT, Accept: "application/json", "X-Goog-Api-Key": key,
          ...(url.includes("geocode.googleapis.com") ? { "X-Goog-FieldMask": "results.formattedAddress,results.location,results.placeId" } : {}),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        timeoutMs, maxResponseBytes: 4_000_000,
      });
      let json: Record<string, unknown> = {};
      try { const j = JSON.parse(r.body.toString("utf8")) as unknown; if (j && typeof j === "object") json = j as Record<string, unknown>; } catch { json = {}; }
      return { status: r.status, body: r.body, json, contentType: r.headers["content-type"] ?? "image/png" };
    } catch { return { error: "request failed" }; }
  }

  private async googleGet(url: string, key: string): Promise<{ status: number; json: Record<string, unknown> } | { error: string }> {
    const r = await this.googleCall("GET", url, key);
    return "error" in r ? r : { status: r.status, json: r.json };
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

  /** One paid call against the per-person minute rate and the daily cap. */
  private async spend(auth: AuthContext, kind: "geocode" | "tile"): Promise<void> {
    const perMinute = kind === "geocode" ? GOOGLE_RATE_LIMITS.geocodePerMinute : GOOGLE_RATE_LIMITS.tilePerMinute;
    const perDay = kind === "geocode" ? GOOGLE_RATE_LIMITS.geocodePerDay : GOOGLE_RATE_LIMITS.tilePerDay;
    const waitMinute = await this.limiter.hit(`maps-google:${kind}:user:${auth.user.id}`, perMinute, 60_000);
    if (waitMinute > 0) throw problems.rateLimited(waitMinute);
    const waitDay = await this.limiter.hit(`maps-google:${kind}:global:day`, perDay, 86_400_000);
    if (waitDay > 0) throw problems.rateLimited(waitDay);
  }

  /** GET /maps/google/geocode?q=... : address -> coordinates, through the server. 404 when Google is off or has no key. */
  async geocode(auth: AuthContext, raw: unknown): Promise<{ results: GooglePlace[] }> {
    const { q } = parse(geocodeQuerySchema, raw);
    await this.requireMapUse(auth);
    const c = await this.cfg(auth);
    if (!c.google_enabled || c.geocoding_provider !== "google") {
      throw problems.notFound("Google geocoding is off.");
    }
    const key = await this.secret(auth);
    if (!key || !GOOGLE_KEY_RE.test(key)) throw problems.notFound("Google Maps has no key.");
    await this.spend(auth, "geocode");
    const url = new URL(`https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(q)}`);
    if (c.google_region) url.searchParams.set("regionCode", c.google_region.toUpperCase());
    const r = await this.googleGet(url.toString(), key);
    if ("error" in r || r.status !== 200) throw this.googleFail();
    const results = Array.isArray(r.json.results) ? r.json.results : [];
    const out: GooglePlace[] = [];
    for (const item of results.slice(0, 5)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const loc = ((rec.geometry as Record<string, unknown> | undefined)?.location ?? rec.location) as Record<string, unknown> | undefined;
      const lat = typeof (loc?.lat ?? loc?.latitude) === "number" ? Number(loc?.lat ?? loc?.latitude) : Number.NaN;
      const lon = typeof (loc?.lng ?? loc?.longitude) === "number" ? Number(loc?.lng ?? loc?.longitude) : Number.NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -85 || lat > 85 || lon < -180 || lon > 180) continue;
      out.push({
        lat,
        lon,
        label: typeof (rec.formatted_address ?? rec.formattedAddress) === "string" ? String(rec.formatted_address ?? rec.formattedAddress) : q,
        place_id: typeof (rec.place_id ?? rec.placeId) === "string" ? String(rec.place_id ?? rec.placeId) : undefined,
      });
    }
    return { results: out };
  }

  /** The Map Tiles API session for one layer + region + key, created once and kept until shortly before it expires. */
  private async sessionFor(layer: GoogleLayer, key: string, region: string): Promise<string | null> {
    const now = Date.now();
    const cacheKey = googleSessionCacheKey(layer, region, key);
    const kept = this.sessions.get(cacheKey);
    if (kept && kept.until > now) return kept.token;
    const r = await this.googleCall("POST", "https://tile.googleapis.com/v1/createSession", key,
      { mapType: layer, language: "en", ...(region ? { region } : {}) });
    if ("error" in r || r.status !== 200) return null;
    const j = r.json as { session?: unknown; expiry?: unknown };
    if (typeof j.session !== "string" || !j.session) return null;
    const until = typeof j.expiry === "string" ? Date.parse(j.expiry) - 60_000 : now + 60 * 60_000;
    this.sessions.set(cacheKey, { token: j.session, until: Number.isFinite(until) ? until : now + 60 * 60_000 });
    return j.session;
  }

  /** GET /maps/google/tiles/:layer/:z/:x/:y : one tile picture, passed through the server. 404 when Google tiles are off. */
  async tile(auth: AuthContext, raw: unknown): Promise<GoogleTile> {
    const p = parse(tileParamsSchema, raw);
    await this.requireMapUse(auth);
    const c = await this.cfg(auth);
    if (!c.google_enabled || c.tile_source !== "google") {
      throw problems.notFound("Google tiles are off.");
    }
    // The layer is the admin's setting, never the caller's choice: a request for the other layer is
    // refused before any key is read or any paid call is spent.
    if (p.layer !== c.google_layer) {
      throw problems.notFound("Google tiles are off for that layer.");
    }
    const key = await this.secret(auth);
    if (!key || !GOOGLE_KEY_RE.test(key)) throw problems.notFound("Google Maps has no key.");
    await this.spend(auth, "tile");
    const fetchTile = async (session: string): Promise<{ status: number; body: Buffer; contentType: string } | null> => {
      const url = new URL(`https://tile.googleapis.com/v1/2dtiles/${p.z}/${p.x}/${p.y}`);
      url.searchParams.set("session", session);
      const r = await this.googleCall("GET", url.toString(), key, undefined, TILE_TIMEOUT_MS);
      if ("error" in r) throw this.googleFail();
      if (r.status === 401 || r.status === 403) return null;
      if (r.status !== 200) throw this.googleFail();
      return { status: r.status, body: r.body, contentType: r.contentType };
    };
    let session = await this.sessionFor(p.layer, key, c.google_region);
    if (!session) throw this.googleFail();
    let tile = await fetchTile(session);
    if (tile === null) {
      // The session went stale: drop it, make one fresh session, try once more.
      this.sessions.delete(googleSessionCacheKey(p.layer, c.google_region, key));
      session = await this.sessionFor(p.layer, key, c.google_region);
      if (!session) throw this.googleFail();
      tile = await fetchTile(session);
      if (tile === null) throw this.googleFail();
    }
    return { body: tile.body, contentType: tile.contentType };
  }
}
