import { Inject, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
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
const USER_AGENT = "Sham-PMIS-maps/1.0 (site planning; non-personal)";
const GOOGLE_HOSTS = new Set(["maps.googleapis.com", "tile.googleapis.com"]);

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
 * Fixed hosts, no redirects, a timeout; answers are trimmed to the few fields the screens use. No usage counting
 * here: the monthly caps and the per-feature counters live in the open Google Maps usage work (SEC-3453).
 */
@Injectable()
export class MapsGoogleService {
  private readonly log = new Logger("maps-google");
  /** The Map Tiles API session token per layer (a session lasts about two weeks; created on first use). */
  private readonly sessions = new Map<string, { token: string; until: number }>();

  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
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

  /** GET /settings/map-google-key (admin.settings view): only whether a key is stored. Never the key. */
  async keyJson(auth: AuthContext): Promise<{ key_configured: boolean }> {
    await this.access.requireAdmin("admin.settings", "view");
    return { key_configured: await this.keyConfigured(auth) };
  }

  /** PUT /settings/map-google-key (admin.settings edit): save a new key, or remove it. Never returns the key. */
  async saveKey(auth: AuthContext, raw: unknown): Promise<{ key_configured: boolean }> {
    const b = parse(mapGoogleKeyPutSchema, raw);
    await this.access.requireAdmin("admin.settings", "edit");
    if (b.clear === true && b.key) {
      throw problems.validation([{ path: "/key", code: "invalid", message: "Save a key, or clear it, not both." }]);
    }
    if (b.clear === true) {
      return this.one<{ key_configured: boolean }>(
        auth, Prisma.sql`SELECT admin_set_map_google_key(NULL::text, TRUE, ${b.reason}::text) AS r`,
      );
    }
    if (!b.key || !GOOGLE_KEY_RE.test(b.key)) {
      throw problems.validation([{ path: "/key", code: "invalid", message: "A Google Maps API key." }]);
    }
    const enc = encryptSecret(this.encKey(), "map-google", Buffer.from(b.key, "utf8"));
    return this.one<{ key_configured: boolean }>(
      auth, Prisma.sql`SELECT admin_set_map_google_key(${enc}::text, FALSE, ${b.reason}::text) AS r`,
    );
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

  /** GET /maps/google/geocode?q=... : address -> coordinates, through the server. 404 when Google is off or has no key. */
  async geocode(auth: AuthContext, raw: unknown): Promise<{ results: GooglePlace[] }> {
    const { q } = parse(geocodeQuerySchema, raw);
    const c = await this.cfg(auth);
    if (!c.google_enabled || c.geocoding_provider !== "google") {
      throw problems.notFound("Google geocoding is off.");
    }
    const key = await this.secret(auth);
    if (!key || !GOOGLE_KEY_RE.test(key)) throw problems.notFound("Google Maps has no key.");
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

  /** The Map Tiles API session for one layer, created once and kept until shortly before it expires. */
  private async sessionFor(layer: GoogleLayer, key: string, region: string): Promise<string | null> {
    const now = Date.now();
    const kept = this.sessions.get(layer);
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
      this.sessions.set(layer, { token: j.session, until: Number.isFinite(until) ? until : now + 60 * 60_000 });
      return j.session;
    } catch {
      return null;
    }
  }

  /** GET /maps/google/tiles/:layer/:z/:x/:y : one tile picture, passed through the server. 404 when Google tiles are off. */
  async tile(auth: AuthContext, raw: unknown): Promise<GoogleTile> {
    const p = parse(tileParamsSchema, raw);
    const c = await this.cfg(auth);
    if (!c.google_enabled || c.tile_source !== "google") {
      throw problems.notFound("Google tiles are off.");
    }
    const key = await this.secret(auth);
    if (!key || !GOOGLE_KEY_RE.test(key)) throw problems.notFound("Google Maps has no key.");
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
      this.sessions.delete(p.layer);
      session = await this.sessionFor(p.layer, key, c.google_region);
      if (!session) throw this.googleFail();
      tile = await fetchTile(session);
      if (tile === null) throw this.googleFail();
    }
    return { body: tile.body, contentType: tile.contentType };
  }
}
