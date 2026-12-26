import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { DbCallService, readDoorNumber } from '../db/db-call.service';
import { SettingsEngineService } from '../platform/settings-engine.service';
import { AutomationFlowsService } from '../jobs/automation-flows.service';
import { gated } from '../jobs/job-gate';
import { JobRegistryService } from '../jobs/job-registry.service';
import { JobRunsService } from '../jobs/job-runs.service';
import { JobsService } from '../jobs/jobs.service';
import { classifyConnector, classifyJob, healthWord, type JobSubject } from './silent-failure';
import { ObservabilityService } from '../observability/observability.service';
import { GatewayAutomationService } from '../contractors/gateway-automation.service';
import { engineConflictPolicy, engineDispatchPlan, parseEngineConflictSettings } from '../jobs/event-coverage-registry';
import {
  normalizeRule, normalizeTowerSettings, orderedEngines, retryableCodes, RULE_ENGINE_ADAPTERS,
  type RuleEngineKey, type TowerSettings,
} from './engine-adapters';

const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  reason,
  settings: z.object({
    enabled: z.boolean().optional(), silent_enabled: z.boolean().optional(), notify_admins: z.boolean().optional(),
    heartbeat_stale_minutes: z.number().int().min(5).max(10080).optional(),
    success_stale_hours: z.number().int().min(1).max(720).optional(),
    connector_stale_hours: z.number().int().min(1).max(720).optional(),
    alert_repeat_hours: z.number().int().min(1).max(720).optional(),
    scan_interval_minutes: z.number().int().min(1).max(1440).optional(),
    engines: z.record(z.enum(['automation_flows', 'alert_rules', 'derive_rules', 'link_triggers']),
      z.object({ enabled: z.boolean().optional(), priority: z.number().int().min(1).max(999).optional() }).strict()).optional(),
  }).strict(),
}).strict();
const toggleBody = z.object({ reason, code: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/), is_active: z.boolean() }).strict();
const retryBody = z.object({ reason, code: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/) }).strict();

/** Retryable codes are derived from the live job registry (registered AND
 * backed by a real runner), never a fixed list. Re-exported for tests. */

/**
 * Automation Control Tower (99962): one read model over loops, jobs,
 * connectors, escalation, health and the four rule engines, plus the unified
 * settings door, the existing job-registry switch, and audited retry through
 * the existing runners. It owns no second store: settings are declared in
 * settings_registry and written through the one settings-engine door
 * (decision 520 guardrail 2, no per-feature write door), alerts and
 * audit live in the database doors of migration 99962, every statement runs
 * through DbCallService in db/ (decision 520 area 4), the scheduled scan
 * asks its job gate through the platform database door, and rule saves stay on
 * each engine's own door (see engine-adapters.ts).
 */
@Injectable()
export class AutomationTowerService {
  private readonly log = new Logger('AutomationTower');
  private timer: NodeJS.Timeout | undefined;
  private lastScanAt = 0;

  constructor(
    private readonly dbDoor: DbDoorService,
    private readonly door: DbCallService,
    private readonly settingsEngine: SettingsEngineService,
    private readonly access: AccessService,
    private readonly registry: JobRegistryService,
    private readonly runs: JobRunsService,
    private readonly jobs: JobsService,
    private readonly flows: AutomationFlowsService,
    private readonly observability: ObservabilityService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly gateway: GatewayAutomationService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    // Tick every minute; the settings interval decides when a scan is due, so
    // an admin change applies without a restart. gated() enforces the registry
    // switch and the single-operation lock, like every other loop.
    this.timer = setInterval(() => void this.maybeScan(), 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async maybeScan(): Promise<void> {
    try {
      const cfg = await this.cfg();
      if (!cfg.enabled || !cfg.silent_enabled) return;
      if (Date.now() - this.lastScanAt < cfg.scan_interval_minutes * 60_000) return;
      this.lastScanAt = Date.now();
      await gated(this.dbDoor.database(), 'silent_failure_monitor', () => this.scanNow());
    } catch (e) {
      this.log.warn(`silent failure scan failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }

  /** One recorded scan pass; the database function owns alerting and audit. */
  scanNow(): Promise<number | null> {
    return this.runs.run('silent_failure_monitor', (tx) =>
      readDoorNumber(tx, Prisma.sql`SELECT silent_failure_scan() AS n`));
  }

  async cfg(): Promise<TowerSettings> {
    return normalizeTowerSettings(
      await this.door.jsonOr<unknown>(Prisma.sql`SELECT automation_tower_cfg() AS j`, null));
  }

  private async engineRules(key: RuleEngineKey, settings: TowerSettings) {
    const adapter = RULE_ENGINE_ADAPTERS.find((a) => a.key === key)!;
    try {
      const j = (await this.door.jsonOr<unknown>(
        Prisma.sql`SELECT ${Prisma.raw(adapter.list_sql)} AS j`, {})) as Record<string, unknown>;
      const list = (Array.isArray(j) ? j : (j.rules ?? j.items ?? [])) as Record<string, unknown>[];
      const rules = (Array.isArray(list) ? list : []).map((r) => normalizeRule(key, r ?? {}, settings));
      return { ...adapter, setting: settings.engines[key], rules, total: rules.length,
               effective: rules.filter((r) => r.effective_enabled).length, error: null as string | null };
    } catch {
      return { ...adapter, setting: settings.engines[key], rules: [], total: 0, effective: 0, error: 'unavailable' };
    }
  }

  async tower(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    const settings = await this.cfg();
    const now = new Date();
    const registry = await this.registry.list() as { version?: number; can_edit?: boolean; items?: Record<string, unknown>[] };
    // Through the definer door (99963): job_runs is revoked from the app
    // role (0045), so a direct table read here answered 403 for every
    // admin. The door returns the same per-loop summary as JSON.
    const runRows = await this.door.json<Array<{
      code: string; last_heartbeat: string | null; last_success: string | null; last_outcome: string | null;
    }>>(Prisma.sql`SELECT automation_tower_jobs_json() AS j`);
    const runsByCode = new Map(runRows.map((r) => [r.code, r]));
    const retryable = new Set(retryableCodes((registry.items ?? []).map((i) => String(i.code))));
    const jobs = (registry.items ?? []).map((item) => {
      const subject: JobSubject = {
        code: String(item.code), is_active: item.is_active !== false, cadence: String(item.cadence ?? ''),
        last_heartbeat: runsByCode.get(String(item.code))?.last_heartbeat ?? null,
        last_success: runsByCode.get(String(item.code))?.last_success ?? null,
        last_outcome: runsByCode.get(String(item.code))?.last_outcome ?? null,
      };
      return { ...item, ...subject, ...classifyJob(subject, settings, now),
               retryable: retryable.has(subject.code) };
    });
    const connectors = (await this.door.rows<Record<string, unknown>>(Prisma.sql`
      SELECT key, kind, display_name_en, display_name_ar, state, health, error_code, last_seen_at, error_since
        FROM pmo_connectors ORDER BY sort_order, key`).catch(() => [] as Record<string, unknown>[]))
      .map((c) => ({ ...c, last_seen_at: c.last_seen_at instanceof Date ? c.last_seen_at.toISOString() : c.last_seen_at,
                      freshness: classifyConnector(
                        c.last_seen_at instanceof Date ? c.last_seen_at.toISOString() : (c.last_seen_at as string | null), settings, now) }));
    const escalation = await this.door.jsonOr<unknown>(Prisma.sql`
      SELECT coalesce((SELECT value FROM settings WHERE key = 'notifications.escalation'), '[]'::jsonb) AS j`, [])
      .catch(() => []);
    const alerts = await this.door.json<{ open: number; items: unknown[] }>(
      Prisma.sql`SELECT automation_silent_alerts_json() AS j`).catch(() => ({ open: 0, items: [] }));
    const engines = [];
    for (const a of orderedEngines(settings)) engines.push(await this.engineRules(a.key, settings));
    // Item 79: SLO burn-rate alerts live in the tower read model beside the
    // silent-failure alerts (same screen, no second alert store).
    const slo = await this.observability.towerSection();
    return {
      settings, can_edit: registry.can_edit === true, registry_version: registry.version ?? null,
      health: healthWord(settings, alerts.open),
      engines, jobs, connectors, escalation, silent_alerts: alerts, slo,
      // Contractors/vendors gateway (carrier 3): outbox health read through the
      // existing tower scan — no gateway cron, no second store.
      contractors_gateway: await this.gateway.towerSummary(),
      // Item 29: the one engine priority/conflict policy under the live
      // tower settings (winner/losers audited), same resolver as dispatch.
      engine_conflict_policy: engineConflictPolicy(parseEngineConflictSettings(settings)),
      // Item 29: the exact dispatch decision the runtime path takes under
      // these settings (executed order, suppressed engines, audit).
      engine_dispatch_plan: engineDispatchPlan(parseEngineConflictSettings(settings)),
      summary: {
        jobs_total: jobs.length, jobs_active: jobs.filter((j) => j.is_active).length,
        jobs_stale: jobs.filter((j) => j.alerts.length > 0).length,
        connectors_total: connectors.length, connectors_stale: connectors.filter((c) => c.freshness === 'stale').length,
        rules_total: engines.reduce((n, e) => n + e.total, 0),
        rules_effective: engines.reduce((n, e) => n + e.effective, 0),
        open_silent_alerts: alerts.open,
        engines_unavailable: engines.filter((e) => e.error !== null).length,
        open_slo_alerts: Number(slo.open_alerts ?? 0),
      },
    };
  }

  /**
   * Save through the one settings-engine write door: the partial body is
   * merged over the current declared value here (zod bounds above), then the
   * complete object is written as automation.control_tower with the reason;
   * the engine enforces the registry declaration, its audit policy (step-up
   * declared) and the audit row. No per-feature write door exists.
   */
  async setSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(settingsBody, raw);
    const cur = await this.cfg();
    const engines = { ...cur.engines };
    for (const [key, v] of Object.entries(b.settings.engines ?? {})) {
      const k = key as RuleEngineKey;
      engines[k] = { ...engines[k], ...v };
    }
    const value: TowerSettings = { ...cur, ...b.settings, engines };
    await this.settingsEngine.save(auth,
      { key: 'automation.control_tower', scope: 'global', value, reason: b.reason }, undefined);
    return this.door.json(Prisma.sql`SELECT automation_tower_settings_json() AS j`);
  }

  /** Enable/disable one loop through the existing audited registry door. */
  async toggleJob(auth: AuthContext, raw: unknown) {
    const b = parse(toggleBody, raw);
    const current = await this.registry.list() as { version?: number; items?: { code: string; is_active: boolean }[] };
    const items = (current.items ?? []).map((i) => ({
      code: i.code, is_active: i.code === b.code ? b.is_active : i.is_active,
    }));
    if (!items.some((i) => i.code === b.code)) throw problems.notFound('The job code does not exist.');
    return this.registry.save(auth, undefined, { jobs: items, reason: b.reason, version: current.version });
  }

  /** Audited retry through the existing runner of the code; never a fake run. */
  async retry(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(retryBody, raw);
    const registry = await this.registry.list() as { items?: { code: string }[] };
    const allowed = retryableCodes((registry.items ?? []).map((i) => String(i.code)));
    if (!allowed.includes(b.code)) {
      throw problems.validation([{ path: '/code', code: 'invalid',
        message: `Retry is available for: ${allowed.join(', ')}.` }]);
    }
    await this.door.json(Prisma.sql`
      SELECT log_audit_write('automation_tower_retry', 'job', ${b.code}::text, NULL,
        ${JSON.stringify({ code: b.code, by: auth.user.id })}::jsonb, ${b.reason}::text) AS j`);
    // Item 29: a tower retry of an engine obeys the same resolver decision
    // as the daily dispatch - switched off in the tower (master or
    // per-engine) means suppressed here too, never executed via retry.
    if (b.code === 'automation_flows') {
      const plan = engineDispatchPlan(parseEngineConflictSettings(await this.cfg()));
      if (!plan.order.includes('automation_flows')) {
        return { code: b.code, result: 0, ok: true, suppressed: true, engine_dispatch_plan: plan };
      }
    }
    const result = b.code === 'daily' ? await this.jobs.runOnce()
      : b.code === 'automation_flows' ? await this.runs.run('automation_flows', (tx) => this.flows.runDaily(tx))
      : b.code === 'security_alerts' ? await this.runs.evaluateAlerts()
      : b.code === 'backup_check' ? await this.runs.backupMissingCheck()
      : b.code === 'log_purge' ? await this.runs.purgeAll().then(() => 1)
      : b.code === 'daily_plan' ? await this.runs.dailyPlanTick()
      : b.code === 'historical_waiver_expire' ? await this.runs.expireHistoricalWaiver()
      : b.code === 'slo_evaluator' ? await this.observability.evaluate('manual')
      : await this.scanNow();
    return { code: b.code, result: result ?? null, ok: result !== null && result !== undefined };
  }
}
