import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { TickingJobService } from "../platform/ticking-job.service";
import { applyContext, jobContext } from "../common/context";
import { JobRunsService } from "../jobs/job-runs.service";
import { gated } from "../jobs/job-gate";
import { metNoUrl, openMeteoUrl, parseMetNo, parseOpenMeteo, type Provider, type WeatherDay } from "./weather.providers";
import { weatherConfigPutSchema, weatherForecastQuerySchema } from "./weather.schema";
import { WEATHER_DEFAULTS, weatherConfigProblems, weatherFingerprint, type WeatherGateConfig } from "./weather-activation";
import { problems } from "../common/problem";

const EVERY_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;
const PER_RUN = 50;
const GAP_MS = 200;
/** MET Norway asks every client to name itself. No contact data of a person goes in. */
const USER_AGENT = "Sham-PMIS-weather-overlay/1.0 (site planning; non-personal)";

interface ConfigJson {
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
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    super(db, "weather", config, EVERY_MS);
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
    const { reason, ...cfg } = parse(weatherConfigPutSchema, raw);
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
    const o = (raw ?? {}) as Record<string, unknown>;
    const num = (k: string, d: number) => (typeof o[k] === "number" ? (o[k] as number) : d);
    const cfg: WeatherGateConfig = {
      enabled: true,
      provider: o.provider === "met_no" ? "met_no" : "open_meteo",
      days: num("days", WEATHER_DEFAULTS.days),
      refresh_minutes: num("refresh_minutes", WEATHER_DEFAULTS.refresh_minutes),
      rain_mm: num("rain_mm", WEATHER_DEFAULTS.rain_mm),
      wind_kmh: num("wind_kmh", WEATHER_DEFAULTS.wind_kmh),
      heat_c: num("heat_c", WEATHER_DEFAULTS.heat_c),
    };
    const bad = weatherConfigProblems(cfg);
    if (bad.length) throw problems.validation(bad.map((code) => ({ path: "/enabled", code, message: code })));
    const days = await this.fetchDays(cfg.provider, 32.8872, 13.1913, 1);
    const ok = days !== null;
    const fingerprint = weatherFingerprint(cfg);
    const reason = typeof o.reason === "string" && o.reason.trim().length >= 3
      ? o.reason.trim() : "weather test connection";
    // Recorded in the database (999989): admin_save_weather_config refuses
    // enabling this exact configuration without this fresh successful row.
    const r = await this.db.tx.$queryRaw<{ j: { at: string } }[]>(Prisma.sql`
      SELECT weather_record_test(${fingerprint}::text, ${ok}::boolean, ${reason}::text) AS j`);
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
    const reason = typeof (raw as { reason?: unknown } | null)?.reason === "string"
      ? String((raw as { reason: string }).reason) : "weather configuration deleted";
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>(Prisma.sql`
      SELECT admin_delete_weather_config(${reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /weather/forecast?site_ids= */
  async forecast(_auth: AuthContext, raw: unknown) {
    const q = parse(weatherForecastQuerySchema, raw);
    // the caller's own region rules decide which sites exist for them
    const ids = q.site_ids.length
      ? await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM sites WHERE id = ANY (${q.site_ids}::uuid[])`)
      : await this.db.tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM sites WHERE is_active LIMIT 2000`;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT weather_forecast_json(${ids.map((x) => x.id)}::uuid[]) AS j`);
    return r[0]!.j;
  }

  /** One fetch of one source. Returns the days, or null when the source did not answer as expected. Never throws. */
  async fetchDays(provider: Provider, lat: number, lon: number, days: number): Promise<WeatherDay[] | null> {
    try {
      const url = provider === "open_meteo" ? openMeteoUrl(lat, lon, days) : metNoUrl(lat, lon);
      const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", "user-agent": USER_AGENT } });
      if (res.status !== 200) return null;
      const j: unknown = await res.json();
      const out = provider === "open_meteo" ? parseOpenMeteo(j) : parseMetNo(j, days);
      return out.length > 0 ? out.slice(0, days) : null;
    } catch {
      return null;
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
    for (const s of due.sites) {
      const days = await this.fetchDays(due.config.provider, s.latitude, s.longitude, due.config.days);
      if (!days) {
        out.failed++;
      } else {
        try {
          await this.db.client.$transaction(async (tx) => {
            await applyContext(tx, jobContext("weather_refresh"));
            await tx.$queryRaw(Prisma.sql`SELECT weather_store(${s.site_id}::uuid, ${due.config.provider}::text, ${s.latitude}::numeric, ${s.longitude}::numeric, ${JSON.stringify(days)}::jsonb)`);
          });
          out.stored++;
        } catch (e) {
          out.failed++;
          this.log.warn(`weather store failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
        }
      }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    await this.runs.finish(run, out.failed > 0 && out.stored === 0 ? "failed" : "ok", out.stored, out.failed > 0 ? `${out.failed} site(s) not refreshed` : null, { stored: out.stored, failed: out.failed });
    return out;
  }
}
