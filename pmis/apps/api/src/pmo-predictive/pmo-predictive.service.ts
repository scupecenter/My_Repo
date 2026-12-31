import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { forecastExposure, portfolioHealth, resolveTowerConfig, towerSummary, type TowerConfig, type TowerException } from "../common/pmo-predictive.rules";
interface PredictiveSettings { enabled?: boolean; forecast_weeks: number; warn_slope_pct?: number; critical_slope_pct?: number;
  health_weights: { spi: number; cpi?: number; risk_exposure: number; overdue_responses: number; exceptions: number; freshness: number };
  control_tower?: Partial<TowerConfig>;
  [key: string]: unknown }
const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({ reason, enabled: z.boolean(), forecast_weeks: z.number().int().min(1).max(26),
  warn_slope_pct: z.number().min(0).max(100), critical_slope_pct: z.number().min(0).max(200),
  health_weights: z.object({ spi: z.number().min(0).max(100), cpi: z.number().min(0).max(100).optional(), risk_exposure: z.number().min(0).max(100),
    overdue_responses: z.number().min(0).max(100), exceptions: z.number().min(0).max(100), freshness: z.number().min(0).max(100) }).strict(),
  control_tower: z.object({ ack_sla_hours: z.number().min(1).max(720), escalation_sla_hours: z.number().min(1).max(2160),
    max_escalation_level: z.number().int().min(0).max(10), notify_channels: z.array(z.enum(["in_app", "email", "sms", "whatsapp"])).max(4) }).strict() }).strict();
const exceptionBody = z.object({ reason, subject_key: z.string().trim().min(1).max(120), title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(), owner: z.string().trim().max(200).nullable().optional(),
  severity: z.enum(["low", "medium", "high", "critical"]).default("medium"), project_id: z.string().uuid().nullable().optional(),
  sla_due_at: z.string().datetime().nullable().optional() }).strict();
const actionBody = z.object({ reason, note: z.string().trim().max(2000).optional() }).strict();

/** Predictive warning + health + control tower (11721), off by default. */
@Injectable()
export class PmoPredictiveService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}
  private async one<T>(sql: Prisma.Sql): Promise<T> { return this.door.rawDoorResult<T>(sql); }
  private async settingsRaw() { return this.one<{ settings: PredictiveSettings; version: number }>(Prisma.sql`SELECT pmo_predictive_settings_json() AS result`); }
  /** Settings read is an admin.settings view, not a dashboard read; the
   * predictive board and the tower below keep their dashboard permission
   * and never return the stored settings themselves. */
  async getSettings(auth: AuthContext) { await this.access.requireModuleView(auth, "admin.settings"); return this.settingsRaw(); }
  async putSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch); const { reason: r, ...cfg } = parse(settingsBody, raw);
    return this.one(Prisma.sql`SELECT admin_save_pmo_predictive_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS result`);
  }
  private async requireEnabled() { const s = await this.settingsRaw();
    if (!s.settings.enabled) throw new ProblemException(404, "not_found", { detail: "Predictive warning and control tower are off." });
    return s.settings; }
  /** Early warning and health from live, region-scoped readings only: the
   * 9794 exposure trend and aggregation in the caller's risks VIEW regions
   * plus the scoped control tower. No caller-supplied numbers; a component
   * with no live reading in scope scores null and leaves the index. */
  async predictive(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); const cfg = await this.requireEnabled();
    const regions = await this.access.regions("risks", "view");
    const inScope = regions === null || regions.length > 0;
    const trend: unknown = !inScope ? [] : await this.one<unknown>(
      Prisma.sql`SELECT pmo_risk_exposure_trend(NULL, NULL, ${regions}, ${cfg.forecast_weeks * 3}::int) AS result`).catch(() => []);
    const trendObj = (trend ?? {}) as { items?: unknown; weeks?: unknown };
    const rawRows: unknown = Array.isArray(trend) ? trend : trendObj.items ?? trendObj.weeks ?? [];
    const rows = (Array.isArray(rawRows) ? rawRows : []) as Array<Record<string, unknown>>;
    const points = rows.flatMap((r, i) => {
      const raw = r.exposure ?? r.total_exposure ?? r.score;
      const exposure = raw === null || raw === undefined ? Number.NaN : Number(raw);
      return Number.isFinite(exposure) ? [{ week: String(r.week ?? r.week_start ?? i), exposure }] : [];
    });
    const snapshotDays = rows.flatMap((r) => {
      const t = typeof r.snapshot_date === "string" ? Date.parse(r.snapshot_date) : Number.NaN;
      return Number.isFinite(t) ? [Math.max(0, Math.floor((Date.now() - t) / 86_400_000))] : [];
    });
    const agg = !inScope ? null : await this.one<{
      portfolio?: { open_total?: unknown; by_band?: { critical?: unknown } };
      responses?: { open_total?: unknown; overdue_total?: unknown };
    } | null>(Prisma.sql`SELECT pmo_risk_aggregation(NULL, NULL, ${regions}, 10) AS result`).catch(() => null);
    const num = (v: unknown): number | null => {
      const n = v === null || v === undefined ? Number.NaN : Number(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const tower = await this.tower(auth);
    // PMO-09: live portfolio SPI/CPI from approved baselines (202612310604 door);
    // null only when PV/AC is 0, with the exclusion reason kept then.
    const evm = !inScope ? null : await this.one<{ spi: number | null; cpi: number | null;
      ev: number; pv: number; ac: number; coverage_pct: number | null } | null>(
      Prisma.sql`SELECT pmo_evm_portfolio_spi(${regions}) AS result`).catch(() => null);
    // The exceptions component counts only inside the caller's risks regions,
    // or for a GLOBAL admin.settings editor (the save/act door test: a
    // region-restricted delegation is refused there and reads no wider here).
    const towerInScope = inScope || await this.one<boolean>(Prisma.sql`SELECT (app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
      AND app_actor_region_filter('admin.settings', 'edit'::"PermissionAction") IS NULL) AS result`).catch(() => false);
    return { forecast: forecastExposure(points, cfg.forecast_weeks, { warn_slope_pct: Number(cfg.warn_slope_pct ?? 5), critical_slope_pct: Number(cfg.critical_slope_pct ?? 15) }), points,
      health: portfolioHealth({
        // No EV/PV (earned/planned value) reading exists in the scoped
        // sources used here (exposure trend, risk aggregation, tower), so
        // SPI is not computed and not proxied from overdue responses; the
        // component is excluded and named as such in the output.
        spi: evm?.spi ?? null,
        cpi: evm?.cpi ?? null,
        spi_coverage_pct: evm?.coverage_pct ?? null,
        spi_unavailable_reason: evm?.spi == null
          ? "SPI not computed: no approved baseline with earned/planned value (EV/PV) in scope, so this component is excluded from the index (not proxied)"
          : undefined,
        critical_risks: num(agg?.portfolio?.by_band?.critical),
        total_risks: num(agg?.portfolio?.open_total),
        overdue_responses: num(agg?.responses?.overdue_total),
        open_responses: num(agg?.responses?.open_total),
        open_exceptions: towerInScope ? tower.total - tower.resolved : null,
        sla_breaches: towerInScope ? tower.sla_breaches : null,
        freshness_days: snapshotDays.length > 0 ? Math.min(...snapshotDays) : null,
      }, cfg.health_weights) };
  }
  /** Scoped read: dashboard view plus the caller's risks VIEW regions; the
   * SQL door re-checks region scope, project membership and the admin door. */
  async tower(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const cfg = await this.requireEnabled();
    const regions = await this.access.regions("risks", "view");
    const rows = await this.one<TowerException[]>(Prisma.sql`SELECT pmo_control_tower_json(${regions}) AS result`);
    // The stored ack/escalation SLA, level cap and notify channels decide
    // the judgement — never the built-in defaults when settings exist.
    return towerSummary(rows, new Date().toISOString(), cfg.control_tower);
  }
  async saveException(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit"); await this.requireEnabled();
    const b = parse(exceptionBody, raw);
    return this.one(Prisma.sql`SELECT pmo_control_tower_save(${JSON.stringify(b)}::jsonb) AS result`);
  }
  async actException(_auth: AuthContext, id: string, action: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const cfg = await this.requireEnabled();
    const b = parse(actionBody, raw); const pid = parse(z.string().uuid(), id);
    const act = parse(z.enum(["acknowledge", "escalate", "resolve"]), action);
    if (act === "escalate") {
      // The stored cap binds a manual escalation too, not only the
      // should-escalate judgement. (The SQL door must enforce the same
      // cap atomically; this pre-check refuses the known over-cap case.)
      const max = resolveTowerConfig(cfg.control_tower).max_escalation_level;
      const rows = await this.one<TowerException[]>(Prisma.sql`SELECT pmo_control_tower_json(NULL) AS result`);
      const current = rows.find((e) => e.id === pid);
      if (current && current.status !== "resolved" && current.escalation_level >= max) {
        throw new ProblemException(409, "invalid_transition",
          { detail: `Escalation level ${current.escalation_level} is already at the stored maximum ${max}.` });
      }
    }
    return this.one(Prisma.sql`SELECT pmo_control_tower_act(${pid}::uuid, ${act}::text, ${JSON.stringify(b)}::jsonb) AS result`);
  }

  // ---- FEAT-28: prediction for failures, energy and On-Air dates ----
  private mlBody(raw: unknown): [string, string] {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return [JSON.stringify(payload), String(reason)];
  }
  async mlDashboard(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one(Prisma.sql`SELECT ml_dashboard_json() AS result`);
  }
  async mlModelSave(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const [payload, reason] = this.mlBody(raw);
    return this.one(Prisma.sql`SELECT ml_model_save(
      ${payload}::jsonb, ${reason}::text) AS result`);
  }
  async mlBacktest(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const b = parse(z.object({
      model_code: z.string().trim().min(1).max(120),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    return this.one(Prisma.sql`SELECT ml_backtest_run(
      ${b.model_code}::text, ${b.reason}::text) AS result`);
  }
  async mlScore(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const [payload, reason] = this.mlBody(raw);
    return this.one(Prisma.sql`SELECT ml_score_run(
      ${payload}::jsonb, ${reason}::text) AS result`);
  }
  async mlDecide(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const b = parse(z.object({
      decision: z.enum(["accepted", "dismissed"]),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    return this.one(Prisma.sql`SELECT ml_score_decide(
      ${id}::uuid, ${b.decision}::text, ${b.reason}::text) AS result`);
  }
}
