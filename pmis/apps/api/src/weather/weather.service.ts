import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { DbDoorService } from "../platform/db-door";
import { TickingJobService } from "../platform/ticking-job.service";
import { applyContext, jobContext } from "../common/context";
import { JobRunsService } from "../jobs/job-runs.service";
import { gated } from "../jobs/job-gate";
import { metNoUrl, openMeteoUrl, parseMetNo, parseOpenMeteo, PROVIDER_HOSTS, type Provider, type WeatherDay } from "./weather.providers";
import { weatherConfigPutSchema, weatherDeleteSchema, weatherForecastQuerySchema, weatherTestSchema } from "./weather.schema";
import {
  applyWeatherFieldMapping, validateWeatherFieldMapping, weatherActivationVerdict,
  weatherCatalogEntry, weatherConfigProblems, weatherConflictDecision, weatherDeletePlan,
  weatherDeliveryKey, weatherFingerprint, weatherRetryDelayMs,
  WEATHER_CATALOG, WEATHER_CONFLICT_POLICY, WEATHER_DEFAULTS, WEATHER_FIELD_MAP, WEATHER_LOCAL_FIELDS,
  type WeatherConflictPolicy, type WeatherCustomFieldMapping, type WeatherGateConfig,
} from "./weather-activation";
import { connectorTemplate } from "../integrations/framework/connector-templates";
import { templateById } from "../integrations/framework/activation";
import { problems } from "../common/problem";
import { requestPinnedHttpsBody, resolveWebhookUrl, retryAfterOf } from "../integrations/pinned-https";

const EVERY_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;
const PER_RUN = 50;
const GAP_MS = 200;
const MAX_ATTEMPTS = 3;
const MAX_BODY_BYTES = 1_000_000;
/** MET Norway asks every client to name itself. No contact data of a person goes in. */
const USER_AGENT = "Workspace-weather-overlay/1.0 (site planning; non-personal)";
const USER_AGENT = "Telecom-ALM-weather-overlay/1.0 (site planning; non-personal)";

interface ConfigJson {
  field_mapping?: WeatherCustomFieldMapping;
  conflict_policy?: WeatherConflictPolicy;
  enabled: boolean;
  provider: Provider;
  days: number;
  refresh_minutes: number;
  rain_mm: number;
  wind_kmh: number;
  heat_c: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}
interface DueJson {
  config: ConfigJson;
  sites: { site_id: string; latitude: number; longitude: number }[];
}

/**
 * N-136 (contract 0.15.2770): the weather forecast per site. Off by default (setting weather.config). The settings doors need admin.settings. The forecast door is open to every signed-in
 * person but returns only sites the caller can see (the sites query runs under the caller's region rules). The job asks one of two free sources, Open-Meteo or MET Norway, for the
 * sites that have no fresh cache row, a few at a time, and stores the days in site_weather. Fixed hosts, no secret, no redirect, a timeout; a failure leaves the old row in place.
 */
@Injectable()
export class WeatherService extends TickingJobService {

  constructor(
    db: DbService,
    dbDoor: DbDoorService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    super(db, dbDoor, "weather", config, EVERY_MS);
  }

  protected tick(): void {
    void gated(this.db, "weather_refresh", () => this.refresh());
  }

  private async dto(c: ConfigJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...c, updated_by };
  }

  /** GET /settings/weather */
  async getConfig() {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>`SELECT weather_config_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/weather */
  async putConfig(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason, ...input } = parse(weatherConfigPutSchema, raw);
    const mapping = validateWeatherFieldMapping(input.field_mapping);
    if (!mapping.ok) {
      throw problems.validation(mapping.errors.map((code) => ({ path: "/field_mapping", code, message: code })));
    }
    const cfg: WeatherGateConfig = {
      ...input, field_mapping: mapping.mapping,
      conflict_policy: input.conflict_policy ?? WEATHER_DEFAULTS.conflict_policy ?? "keep_last_good",
    };
    this.assertCatalogue(cfg);
    const bad = weatherConfigProblems(cfg);
    if (bad.length) throw problems.validation(bad.map((code) => ({ path: "/enabled", code, message: code })));
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>(Prisma.sql`
      SELECT admin_save_weather_config(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /**
   * POST /settings/weather/test (package 12): probe the chosen free source
   * on its fixed official host and return the configuration fingerprint a
   * successful test unlocks. No secret exists and none is returned.
   */
  async testConnection(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const body = parse(weatherTestSchema, raw);
    const cfg: WeatherGateConfig = {
      enabled: true,
      provider: body.provider,
      days: body.days,
      refresh_minutes: body.refresh_minutes,
      rain_mm: body.rain_mm,
      wind_kmh: body.wind_kmh,
      heat_c: body.heat_c,
      field_mapping: validateWeatherFieldMapping(body.field_mapping).mapping,
      conflict_policy: body.conflict_policy ?? WEATHER_DEFAULTS.conflict_policy ?? "keep_last_good",
    };
    this.assertCatalogue(cfg);
    const bad = weatherConfigProblems(cfg);
    if (bad.length) throw problems.validation(bad.map((code) => ({ path: "/enabled", code, message: code })));
    const days = await this.fetchDays(cfg.provider, 32.8872, 13.1913, cfg.days);
    const fingerprint = weatherFingerprint(cfg);
    const verdict = weatherActivationVerdict({
      cfg, testedFingerprint: days !== null ? fingerprint : null, testOk: days !== null,
    });
    const ok = verdict.allowed;
    // Recorded in the database (999989): admin_save_weather_config refuses
    // enabling this exact configuration without this fresh successful row.
    const r = await this.db.tx.$queryRaw<{ j: { at: string } }[]>(Prisma.sql`
      SELECT weather_record_test(${fingerprint}::text, ${ok}::boolean, ${body.reason}::text) AS j`);
    return { ok, provider: cfg.provider, fingerprint, tested_at: r[0]?.j?.at ?? null };
  }

  /**
   * DELETE /settings/weather (package 12): complete delete through the audited
   * admin_delete_weather_config door (999989): OFF defaults, every
   * site_weather cache row and the recorded test are deleted; the refresh
   * job stops and the forecast door serves nothing while OFF.
   */
  async deleteConfig(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason } = parse(weatherDeleteSchema, raw);
    const plan = weatherDeletePlan();
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>(Prisma.sql`
      SELECT admin_delete_weather_config(${reason}::text, ${version}::int) AS j`);
    const out = await this.dto(r[0]!.j);
    if (out.enabled) {
      throw problems.validation([{ path: "/enabled", code: "weather_delete_incomplete", message: plan[0]! }]);
    }
    this.log.log(`weather delete executed: ${plan.join("; ")}`);
    return out;
  }

  /** GET /weather/forecast?site_ids=&limit=&offset= (package 12 pagination) */
  async forecast(_auth: AuthContext, raw: unknown) {
    const q = parse(weatherForecastQuerySchema, raw);
    // the caller's own region rules decide which sites exist for them
    const where = q.site_ids.length
      ? Prisma.sql`is_active AND id = ANY (${q.site_ids}::uuid[])`
      : Prisma.sql`is_active`;
    const counted = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM sites WHERE ${where}`);
    const total = counted[0]?.n ?? 0;
    const ids = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM sites WHERE ${where} ORDER BY id LIMIT ${q.limit}::int OFFSET ${q.offset}::int`);
    const page = ids.map((x) => x.id);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT weather_forecast_json(${page}::uuid[]) AS j`);
    return { ...r[0]!.j, total, limit: q.limit, offset: q.offset };
  }

  /**
   * One fetch of one source (package 12, point 7): every request goes
   * through pinned-https (resolve once, validate every address, connect
   * only to those addresses; SSRF / DNS-rebinding defence) to the fixed
   * official host of the provider, redirects are never followed, the body
   * is capped, and a network failure, 429 or 5xx is retried with backoff
   * (Retry-After honoured, bounded). Returns the days, or null when the
   * source did not answer as expected after every attempt. Never throws,
   * never logs a secret (none exists) or the coordinates.
   */
  async fetchDays(provider: Provider, lat: number, lon: number, days: number): Promise<WeatherDay[] | null> {
    const url = provider === "open_meteo" ? openMeteoUrl(lat, lon, days) : metNoUrl(lat, lon);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      let retryAfter: number | undefined;
      try {
        const resolved = await resolveWebhookUrl(url);
        if ("error" in resolved) {
          // A DNS failure is transient and retried; a blocked address never is.
          if (resolved.error !== "host not found") return null;
        } else if (resolved.target.host !== PROVIDER_HOSTS[provider]) return null;
        else {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: "GET",
          headers: { accept: "application/json", "user-agent": USER_AGENT },
          timeoutMs: TIMEOUT_MS,
          maxResponseBytes: MAX_BODY_BYTES,
        });
        if (res.status === 200) {
          const j: unknown = JSON.parse(res.body.toString("utf8"));
          const out = provider === "open_meteo" ? parseOpenMeteo(j) : parseMetNo(j, days);
          return out.length > 0 ? out.slice(0, days) : null;
        }
        if (res.status !== 429 && res.status < 500) return null;
        retryAfter = retryAfterOf(res.headers);
        }
      } catch {
        // network, TLS, timeout or an oversized/malformed body: retry below
      }
      if (attempt < MAX_ATTEMPTS - 1) {
        await new Promise((r) => setTimeout(r, weatherRetryDelayMs(attempt, retryAfter)));
      }
    }
    return null;
  }

  /**
   * Catalogue gate: the weather entry in the package catalogue, both unified
   * connector catalogues and the provider field map must agree (tab 7, OFF
   * by default, no secret, pinned official host, every local field mapped
   * for the chosen provider) before a save or a test may proceed.
   */
  private assertCatalogue(cfg: WeatherGateConfig): void {
    const entry = weatherCatalogEntry("weather");
    const tpl = connectorTemplate("weather");
    const act = templateById("weather");
    const mapped = WEATHER_LOCAL_FIELDS.every((f) => WEATHER_FIELD_MAP[f][cfg.provider]);
    if (!entry || WEATHER_CATALOG.length !== 1 || entry !== WEATHER_CATALOG[0]
        || entry.defaultEnabled || entry.secretFields.length
        || !(entry.hosts as readonly string[]).includes(PROVIDER_HOSTS[cfg.provider])
        || !tpl || tpl.catalog_id !== entry.catalogId || tpl.package_no !== entry.packageNo
        || tpl.tab !== entry.tab || tpl.tab_key !== entry.tabKey
        || !tpl.display_name_ar || tpl.default_enabled !== false || tpl.secret_fields.length
        || !act || act.authType !== "none" || act.secretFields.length || !mapped) {
      throw problems.validation([{
        path: "/provider", code: "weather_catalogue_mismatch",
        message: "Weather catalogue entry is missing or inconsistent.",
      }]);
    }
  }

  /** Cached provider of one site through the definer door; null on any failure (weather_store still guards). */
  private async existingProvider(siteId: string): Promise<string | null> {
    try {
      return await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("weather_refresh"));
        const r = await tx.$queryRaw<{ p: string | null }[]>(
          Prisma.sql`SELECT weather_existing_provider(${siteId}::uuid) AS p`);
        return r[0]?.p ?? null;
      });
    } catch {
      return null;
    }
  }

  /**
   * Delivery log / DLQ on the ONE automation_event_outbox (package 12
   * completion): a failed site lands dead with its dedupe key, a stored
   * site lands done, a manual conflict lands pending for an admin; never a
   * parallel queue, never coordinates or secrets.
   */
  private async recordDelivery(siteId: string, provider: Provider,
    status: "done" | "dead" | "pending", attempts: number, error: string | null): Promise<void> {
    try {
      const day = new Date().toISOString().slice(0, 10);
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("weather_refresh"));
        await tx.$queryRaw(Prisma.sql`SELECT weather_delivery_record(${weatherDeliveryKey(siteId, provider, day)}::text, ${siteId}::uuid, ${provider}::text, ${status}::text, ${attempts}::int, ${error}::text)`);
      });
    } catch (e) {
      this.log.warn(`weather delivery log failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
    }
  }

  /** The job: refreshes what is due. One job_runs row (`weather_refresh`) per run that had something to fetch. Never throws. */
  refresh(): Promise<{ due: number; stored: number; failed: number }> {
    if (this.busy) return this.busy as Promise<{ due: number; stored: number; failed: number }>;
    const p = this.drain().finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  private async drain(): Promise<{ due: number; stored: number; failed: number }> {
    const out = { due: 0, stored: 0, failed: 0 };
    let due: DueJson;
    try {
      due = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("weather_refresh"));
        const r = await tx.$queryRaw<{ j: DueJson }[]>(Prisma.sql`SELECT weather_due_json(${PER_RUN}::int) AS j`);
        return r[0]!.j;
      });
    } catch (e) {
      this.log.warn(`weather due failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      return out;
    }
    if (!due.config.enabled || due.sites.length === 0) return out;
    out.due = due.sites.length;
    const run = await this.runs.start("weather_refresh");
    const deadLetter: string[] = [];
    for (const s of due.sites) {
      const days = await this.fetchDays(due.config.provider, s.latitude, s.longitude, due.config.days);
      if (!days) {
        out.failed++;
        deadLetter.push(s.site_id);
        const keep = weatherConflictDecision({
          policy: due.config.conflict_policy ?? WEATHER_DEFAULTS.conflict_policy ?? "keep_last_good",
          existingProvider: null, provider: due.config.provider, fetchOk: false,
        });
        await this.recordDelivery(s.site_id, due.config.provider, "dead", MAX_ATTEMPTS,
          `fetch failed after retries; ${keep.reason}`);
        this.log.warn(`weather fetch dead-lettered after retries: site ${s.site_id} provider ${due.config.provider}`);
      } else {
        try {
          const existingProvider = await this.existingProvider(s.site_id);
          const decision = weatherConflictDecision({
            policy: due.config.conflict_policy ?? WEATHER_DEFAULTS.conflict_policy ?? "keep_last_good",
            existingProvider, provider: due.config.provider, fetchOk: true,
          });
          if (decision.action === "conflict") {
            out.failed++;
            await this.recordDelivery(s.site_id, due.config.provider, "pending", 0,
              `${WEATHER_CONFLICT_POLICY}; ${decision.reason}; cached row belongs to ${existingProvider}`);
            this.log.warn(`weather manual conflict pending for admin: site ${s.site_id} provider ${due.config.provider}`);
          } else {
            const mapped = applyWeatherFieldMapping(
              days as unknown as Record<string, unknown>[], due.config.field_mapping);
            await this.db.client.$transaction(async (tx) => {
              await applyContext(tx, jobContext("weather_refresh"));
              await tx.$queryRaw(Prisma.sql`SELECT weather_store(${s.site_id}::uuid, ${due.config.provider}::text, ${s.latitude}::numeric, ${s.longitude}::numeric, ${JSON.stringify(mapped)}::jsonb)`);
            });
            await this.recordDelivery(s.site_id, due.config.provider, "done", 1, null);
            out.stored++;
          }
        } catch (e) {
          out.failed++;
          deadLetter.push(s.site_id);
          this.log.warn(`weather store failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
        }
      }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    await this.runs.finish(run, out.failed > 0 && out.stored === 0 ? "failed" : "ok", out.stored, out.failed > 0 ? `${out.failed} site(s) dead-lettered after retries: ${deadLetter.slice(0, 20).join(",")}` : null, { stored: out.stored, failed: out.failed, dead_letter: deadLetter });
    return out;
  }
}
