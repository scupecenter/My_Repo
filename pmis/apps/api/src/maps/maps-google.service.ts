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

export type GoogleTileSource = "self_hosted" | "google";
export type GoogleLayer = "roadmap" | "satellite";
export type GeocodingProvider = "none" | "google";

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
export const GOOGLE_KEY_RE = /^[A-Za-z0-9_-]{20,100}$/;
const TIMEOUT_MS = 8000;
const TILE_TIMEOUT_MS = 10_000;
export const GOOGLE_MAPS_USER_AGENT = "Telecom-Site-Delivery-Workspace-maps/1.0 (site planning; non-personal)";
const USER_AGENT = GOOGLE_MAPS_USER_AGENT;
const GOOGLE_HOSTS = new Set(["maps.googleapis.com", "tile.googleapis.com"]);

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
    const enc = encryptSecret(this.encKey(), "map-google", Buffer.from(b.key, "utf8"));
    const saved = await this.one<{ key_configured: boolean; version: number }>(
      auth, Prisma.sql`SELECT admin_set_map_google_key(${enc}::text, FALSE, ${b.reason}::text, ${version}::int) AS r`,
    );
    this.sessions.clear();
    return saved;
  }

  /** One GET to a fixed Google host: https only, no redirects, a timeout, the key never in a log or an error text. */
  private async googleGet(url: string): Promise<{ status: number; json: Record<string, unknown> } | { error: string }> {
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      return { error: "bad url" };
    }
    if (!GOOGLE_HOSTS.has(host)) return { error: "fixed hosts only" };
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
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
      return { status: res.status, json };
    } catch (e) {
      return { error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed" };
    }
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
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("address", q);
    url.searchParams.set("key", key);
    if (c.google_region) url.searchParams.set("region", c.google_region.toLowerCase());
    const r = await this.googleGet(url.toString());
    if ("error" in r || r.status !== 200) throw this.googleFail();
    const results = Array.isArray(r.json.results) ? r.json.results : [];
    const out: GooglePlace[] = [];
    for (const item of results.slice(0, 5)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const loc = (rec.geometry as Record<string, unknown> | undefined)?.location as Record<string, unknown> | undefined;
      const lat = typeof loc?.lat === "number" ? loc.lat : NaN;
      const lon = typeof loc?.lng === "number" ? loc.lng : NaN;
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

  /** The Map Tiles API session for one layer + region + key, created once and kept until shortly before it expires. */
  private async sessionFor(layer: GoogleLayer, key: string, region: string): Promise<string | null> {
    const now = Date.now();
    const cacheKey = googleSessionCacheKey(layer, region, key);
    const kept = this.sessions.get(cacheKey);
    if (kept && kept.until > now) return kept.token;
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
      if (typeof j.session !== "string" || !j.session) return null;
      const until = typeof j.expiry === "string" ? Date.parse(j.expiry) - 60_000 : now + 60 * 60_000;
      this.sessions.set(cacheKey, { token: j.session, until: Number.isFinite(until) ? until : now + 60 * 60_000 });
      return j.session;
    } catch {
      return null;
    }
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
