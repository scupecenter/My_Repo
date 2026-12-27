import { Inject, Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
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
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import {
  MAP_PROVIDERS, activationValid, applyFieldMapping, buildProviderRequest, conflictDecision, dedupeKey,
  mapProvider, mapTemplateKey, nextCursor, nextPage, normalizePlaces, normalizeRoute,
  providerFingerprint, retryDecision, secretHashOf, testFresh,
  type MapOperation, type MapProviderKey, type ProviderInput,
} from "./maps-providers";
import {
  mapGeocodeQuerySchema, mapLinkApplySchema, mapProviderParamSchema, mapProviderPutSchema,
  mapProviderTestSchema, mapReverseQuerySchema, mapRouteQuerySchema, mapTileParamsSchema,
} from "./maps-providers.schema";

interface ProviderState {
  provider: MapProviderKey; enabled: boolean; config: Record<string, unknown>;
  field_mapping: Record<string, string>; conflict_policy: string;
  has_secret: boolean; fingerprint: string; test_status: string | null;
  test_fingerprint: string | null; tested_at: string | null; version: number;
  template_key?: string; test_fresh?: boolean; exists?: boolean;
}

/**
 * Maps providers (26 Google + 46 Nominatim/OSRM/Mapbox/HERE), activation-only:
 * admin enters config + sealed secret in Settings, runs Test (pinned-https to
 * the provider's allowlisted host), and only a passed test whose fingerprint
 * matches the saved config+secret can activate. Every edit disables and
 * invalidates the test. Calls retry transient failures with backoff, then
 * land in the delivery log as DLQ; every outcome is logged and emitted once
 * through automation_event_outbox (the sole outbox, dedupe-keyed). No env
 * secret, no bare fetch, no secret in any response or log line.
 */
@Injectable()
export class MapsProvidersService {
  private readonly log = new Logger("maps-providers");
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
  private one<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> { return this.dbCall.call<T>(auth, sql); }

  private async state(auth: AuthContext, provider: MapProviderKey): Promise<ProviderState> {
    const j = await this.one<ProviderState>(auth, Prisma.sql`SELECT maps_provider_json(${provider}::text) AS r`);
    return j;
  }
  private async secret(auth: AuthContext, provider: MapProviderKey): Promise<string> {
    const enc = await this.dbCall.call<string>(auth, Prisma.sql`SELECT coalesce(maps_provider_secret(${provider}::text), '') AS r`);
    if (!enc) return "";
    // Central AAD first; legacy draft/old-Google envelopes still decrypt after migration.
    for (const aad of [mapTemplateKey(provider), `maps-${provider}`, "map-google"]) {
      try { return decryptSecret(this.encKey(), aad, enc).toString("utf8"); } catch { /* try next */ }
    }
    this.log.warn(`the stored ${provider} secret does not decrypt`);
    return "";
  }

  /** GET /maps/providers: catalogue + state (has_secret only, never the secret). */
  async catalogue(auth: AuthContext) {
    const rows = await this.one<ProviderState[]>(auth, Prisma.sql`SELECT maps_providers_json() AS r`);
    const byKey = new Map(rows.map((r) => [r.provider, r]));
    return {
      tab: "maps",
      providers: MAP_PROVIDERS.map((def) => {
        const s = byKey.get(def.key);
        return {
          ...def,
          enabled: s?.enabled ?? false,
          active: s ? activationValid(s) : false,
          has_secret: s?.has_secret ?? false,
          config: s?.config ?? def.default_config,
          field_mapping: s?.field_mapping ?? {},
          conflict_policy: s?.conflict_policy ?? "manual",
          test_status: s?.test_status ?? null,
          tested_at: s?.tested_at ?? null,
          test_fresh: testFresh(s?.tested_at),
          fingerprint: s?.fingerprint ?? "",
          exists: s?.exists ?? false,
          version: s?.version ?? 0,
        };
      }),
    };
  }

  private async requireAdmin(auth: AuthContext): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin manages maps providers." });
    }
    await this.stepUp.require(auth);
  }

  /** PUT /settings/maps-providers/:provider — save config/secret; disables + invalidates test. */
  async save(auth: AuthContext, rawParams: unknown, ifMatch: string | undefined, raw: unknown) {
    const { provider } = parse(mapProviderParamSchema, rawParams);
    const b = parse(mapProviderPutSchema, raw);
    const version = parseIfMatch(ifMatch);
    await this.requireAdmin(auth);
    const currentSecret = b.clear_secret ? "" : b.secret ?? (await this.secret(auth, provider));
    const fingerprint = providerFingerprint(provider, { config: b.config, field_mapping: b.field_mapping, conflict_policy: b.conflict_policy }, secretHashOf(currentSecret));
    const enc = b.secret ? encryptSecret(this.encKey(), mapTemplateKey(provider), Buffer.from(b.secret, "utf8")) : null;
    return this.one(auth, Prisma.sql`SELECT maps_provider_save(${provider}::text, ${JSON.stringify(b.config)}::jsonb,
      ${enc}::text, ${b.clear_secret === true}::boolean, ${JSON.stringify(b.field_mapping)}::jsonb,
      ${b.conflict_policy}::text, ${fingerprint}::text, ${b.reason}::text, ${version}::int) AS r`);
  }

  /** One pinned call with retry/backoff; logs + outbox-emits the final outcome (DLQ on exhaustion). */
  private async callRaw(auth: AuthContext, provider: MapProviderKey, op: MapOperation, input: ProviderInput, secret: string, config: Record<string, unknown>, reqOverride?: { method: "GET" | "POST"; url: string; headers: Record<string, string>; body?: string }) {
    const def = mapProvider(provider)!;
    const req = reqOverride ?? buildProviderRequest(provider, op, input, secret, config);
    const host = new URL(req.url).hostname;
    if (!def.hosts.includes(host)) throw new ProblemException(502, "internal_error", { detail: "Provider host is not allowlisted." });
    const subject = `${op}:${input.q ?? ""}:${input.lat ?? ""},${input.lon ?? ""}:${(input.points ?? []).join(";")}:${input.z ?? ""}/${input.x ?? ""}/${input.y ?? ""}:${randomUUID()}`;
    const dedupe = dedupeKey(provider, op, subject);
    let lastStatus: number | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        const resolved = await resolveWebhookUrl(req.url);
        if ("error" in resolved) throw new Error(resolved.error);
        const r = await requestPinnedHttpsBody(resolved.target, {
          method: req.method, headers: { "User-Agent": "Telecom-Maps/1.0 (site planning; non-personal)", ...req.headers },
          body: req.body, timeoutMs: 10_000, maxResponseBytes: 2_000_000,
        });
        lastStatus = r.status;
        if (r.status >= 200 && r.status < 300) {
          await this.record(auth, provider, op, "delivered", attempt, r.status, dedupe);
          return r;
        }
      } catch { lastStatus = null; }
      const decision = retryDecision(attempt, lastStatus);
      if (decision.action === "dlq") {
        await this.record(auth, provider, op, "dlq", attempt, lastStatus, dedupe);
        throw new ProblemException(502, "internal_error", { detail: `${def.label_en} did not answer.` });
      }
      await new Promise((res) => setTimeout(res, decision.delay_ms));
    }
  }

  private async call(auth: AuthContext, provider: MapProviderKey, op: MapOperation, input: ProviderInput, secret: string, config: Record<string, unknown>) {
    const r = await this.callRaw(auth, provider, op, input, secret, config);
    try { return JSON.parse(r.body.toString("utf8")) as unknown; } catch { return {}; }
  }

  private async record(auth: AuthContext, provider: string, op: string, status: string, attempts: number, httpStatus: number | null, dedupe: string): Promise<void> {
    try {
      await this.one(auth, Prisma.sql`SELECT maps_provider_delivery_log(${provider}::text, ${op}::text, ${status}::text,
        ${attempts}::int, ${httpStatus}::int, ${dedupe}::text) AS r`);
    } catch { this.log.warn(`maps delivery log failed for ${provider}/${op}`); }
  }

  /** POST /settings/maps-providers/:provider/test — prove the exact saved (or candidate) secret+config. */
  async test(auth: AuthContext, rawParams: unknown, raw: unknown) {
    const { provider } = parse(mapProviderParamSchema, rawParams);
    const b = parse(mapProviderTestSchema, raw);
    await this.access.requireAdmin("admin.settings", "view");
    const s = await this.state(auth, provider);
    if (!s.exists) throw problems.validation([{ path: "/provider", code: "invalid", message: "Save the provider config and secret first, then test." }]);
    const secret = b.secret ?? (await this.secret(auth, provider));
    const def = mapProvider(provider)!;
    if (def.secret_required && !secret) throw problems.validation([{ path: "/secret", code: "invalid", message: "A sealed secret is required." }]);
    const fingerprint = providerFingerprint(provider, { config: s.config, field_mapping: s.field_mapping, conflict_policy: s.conflict_policy }, secretHashOf(secret));
    let ok = false;
    try {
      const payload = await this.call(auth, provider, "test", { q: "Tripoli", points: [[32.9, 13.2], [32.8, 13.1]] }, secret, s.config);
      ok = provider === "osrm" ? normalizeRoute(provider, payload).found : normalizePlaces(provider, payload).length > 0;
    } catch { ok = false; }
    await this.one(auth, Prisma.sql`SELECT maps_provider_record_test(${provider}::text, ${ok}::boolean, ${fingerprint}::text) AS r`);
    return { ok, provider, fingerprint, detail: ok ? "Connection test passed." : "Connection test failed." };
  }

  /** POST /settings/maps-providers/:provider/activate — only with a matching passed test. */
  async activate(auth: AuthContext, rawParams: unknown) {
    const { provider } = parse(mapProviderParamSchema, rawParams);
    await this.requireAdmin(auth);
    return this.one(auth, Prisma.sql`SELECT maps_provider_activate(${provider}::text) AS r`);
  }

  /** POST /settings/maps-providers/:provider/deactivate — off, config/secret kept. */
  async deactivate(auth: AuthContext, rawParams: unknown) {
    const { provider } = parse(mapProviderParamSchema, rawParams);
    await this.requireAdmin(auth);
    return this.one(auth, Prisma.sql`SELECT maps_provider_deactivate(${provider}::text) AS r`);
  }

  /** DELETE /settings/maps-providers/:provider — full delete: config, secret, links, log, usage. */
  async remove(auth: AuthContext, rawParams: unknown) {
    const { provider } = parse(mapProviderParamSchema, rawParams);
    await this.requireAdmin(auth);
    return this.one(auth, Prisma.sql`SELECT maps_provider_delete(${provider}::text) AS r`);
  }

  private async gate(auth: AuthContext, provider: MapProviderKey): Promise<{ s: ProviderState; secret: string }> {
    if (await this.access.hasGrant(auth, "sites", "view")) { /* map user */ }
    else if (await this.access.hasGrant(auth, "dashboard", "view")) { /* map user */ }
    else if (await this.access.isAdmin("admin.settings", "view")) { /* settings admin */ }
    else throw new ProblemException(403, "module_forbidden", { detail: "You cannot use sites or dashboard." });
    const s = await this.state(auth, provider);
    if (!activationValid(s)) throw problems.notFound(`${mapProvider(provider)!.label_en} is off or its test is stale.`);
    const wait = await this.limiter.hit(`maps:${provider}:user:${auth.user.id}`, 60, 60_000);
    if (wait > 0) throw problems.rateLimited(wait);
    return { s, secret: await this.secret(auth, provider) };
  }

  private featureOn(s: ProviderState, feature: string): boolean {
    const f = (s.config.features ?? {}) as Record<string, unknown>;
    return f[feature] !== false;
  }

  /** Collect every native page (Google pageToken, Nominatim exclude ids, HERE offset). */
  private async collect(auth: AuthContext, provider: MapProviderKey, op: "geocode" | "places",
    input: ProviderInput, secret: string, config: Record<string, unknown>) {
    const seen = new Set<string>();
    const results = await nextPage(async (cursor) => {
      const pageInput = { ...input, cursor: cursor ?? input.cursor };
      const payload = await this.call(auth, provider, op, pageInput, secret, config);
      const items = normalizePlaces(provider, payload).filter((i) => {
        const k = i.external_id ?? `${i.lat},${i.lon},${i.label}`;
        if (seen.has(k)) return false;
        seen.add(k); return true;
      });
      return { items, next: nextCursor(provider, payload, normalizePlaces(provider, payload), pageInput, config) };
    });
    return results;
  }

  async geocode(auth: AuthContext, raw: unknown) {
    const q = parse(mapGeocodeQuerySchema, raw);
    const { s, secret } = await this.gate(auth, q.provider);
    if (!this.featureOn(s, "geocoding")) throw problems.notFound("Geocoding is off for this provider.");
    return { provider: q.provider, results: await this.collect(auth, q.provider, "geocode", { q: q.q, cursor: q.cursor }, secret, s.config) };
  }
  async reverse(auth: AuthContext, raw: unknown) {
    const q = parse(mapReverseQuerySchema, raw);
    const { s, secret } = await this.gate(auth, q.provider);
    if (!this.featureOn(s, "geocoding")) throw problems.notFound("Geocoding is off for this provider.");
    const payload = await this.call(auth, q.provider, "reverse", { lat: q.lat, lon: q.lon }, secret, s.config);
    return { provider: q.provider, results: normalizePlaces(q.provider, payload) };
  }
  async places(auth: AuthContext, raw: unknown) {
    const q = parse(mapGeocodeQuerySchema, raw);
    const { s, secret } = await this.gate(auth, q.provider);
    if (!this.featureOn(s, "places")) throw problems.notFound("Places is off for this provider.");
    return { provider: q.provider, results: await this.collect(auth, q.provider, "places", { q: q.q, cursor: q.cursor }, secret, s.config) };
  }

  /** GET tiles through the server; the provider secret never reaches the browser. */
  async tile(auth: AuthContext, rawParams: unknown): Promise<{ body: Buffer; contentType: string; attribution: string }> {
    const p = parse(mapTileParamsSchema, rawParams);
    const { s, secret } = await this.gate(auth, p.provider);
    const def = mapProvider(p.provider)!;
    if (!def.operations.includes("tiles") || !this.featureOn(s, "tiles")) throw problems.notFound("Tiles are off for this provider.");
    if (p.provider === "google") {
      const sessionPayload = await this.call(auth, "google", "tiles", {}, secret, s.config) as { session?: unknown };
      if (typeof sessionPayload.session !== "string" || !sessionPayload.session) {
        throw new ProblemException(502, "internal_error", { detail: "Google Maps did not answer." });
      }
      const layer = s.config.layer === "satellite" ? "satellite" : "roadmap";
      void layer;
      const r = await this.callRaw(auth, "google", "tiles", { z: p.z, x: p.x, y: p.y }, secret, s.config, {
        method: "GET",
        url: `https://tile.googleapis.com/v1/2dtiles/${p.z}/${p.x}/${p.y}?session=${encodeURIComponent(sessionPayload.session)}`,
        headers: { Accept: "image/png", "X-Goog-Api-Key": secret },
      });
      return { body: r.body, contentType: r.headers["content-type"] ?? "image/png", attribution: def.attribution };
    }
    const r = await this.callRaw(auth, p.provider, "tiles", { z: p.z, x: p.x, y: p.y }, secret, s.config);
    return { body: r.body, contentType: r.headers["content-type"] ?? "image/png", attribution: def.attribution };
  }
  async route(auth: AuthContext, raw: unknown) {
    const q = parse(mapRouteQuerySchema, raw);
    const { s, secret } = await this.gate(auth, q.provider);
    if (!this.featureOn(s, "routing")) throw problems.notFound("Routing is off for this provider.");
    const points = q.points.split(";").map((p) => p.split(",").map(Number) as [number, number]);
    const payload = await this.call(auth, q.provider, "route", { points }, secret, s.config);
    return { provider: q.provider, ...normalizeRoute(q.provider, payload) };
  }

  /** POST /maps/providers/link — inbound apply through custom mapping + conflict policy, FK to sites. */
  async link(auth: AuthContext, raw: unknown) {
    const b = parse(mapLinkApplySchema, raw);
    const { s } = await this.gate(auth, b.provider);
    const mapped = applyFieldMapping(b.record, s.field_mapping);
    const existing = await this.one<{ mapped: Record<string, unknown> } | null>(auth,
      Prisma.sql`SELECT maps_provider_link_json(${b.provider}::text, ${b.external_id}::text) AS r`);
    const decision = conflictDecision(
      (["manual", "provider_wins", "local_wins"].includes(s.conflict_policy) ? s.conflict_policy : "manual") as "manual" | "provider_wins" | "local_wins",
      existing?.mapped ?? {}, mapped);
    if (decision === "keep") return { decision, applied: false };
    return this.one(auth, Prisma.sql`SELECT maps_provider_link_apply(${b.provider}::text, ${b.external_id}::text,
      ${b.site_id}::uuid, ${JSON.stringify(mapped)}::jsonb, ${decision}::text) AS r`);
  }

  /** GET /maps/providers/report — Report Center rows (usage, deliveries, DLQ per provider). */
  async report(auth: AuthContext) {
    await this.access.requireAdmin("admin.settings", "view");
    return this.one(auth, Prisma.sql`SELECT maps_provider_report_json() AS r`);
  }

  /** GET /maps/providers/mobile-summary — Connect Mobile surface: active providers only, no secrets. */
  async mobileSummary(auth: AuthContext) {
    const cat = await this.catalogue(auth);
    return {
      providers: cat.providers.filter((p) => p.active).map((p) => ({
        key: p.key, label_en: p.label_en, label_ar: p.label_ar, operations: p.operations,
      })),
    };
  }
}
