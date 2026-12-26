import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { applyContext, jobContext } from '../common/context';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { DbService } from '../db/db.service';
import { gated } from '../jobs/job-gate';
import { SettingsEngineService } from '../platform/settings-engine.service';
import {
  OTEL_DEFAULTS, evaluateSlo, exporterMayReceiveEnvHeaders, isSloEcho,
  normalizeOtelSettings, otelReadiness,
  otlpMetricsPayload, otlpTracePayload, red, setOtelRuntime,
  type OtelSettings, type SloObservation, type SpanRecord,
} from './otel';

const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  reason,
  settings: z.object({
    enabled: z.boolean().optional(),
    service_name: z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/).optional(),
    environment: z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/).optional(),
    sample_rate_percent: z.number().min(0).max(100).optional(),
    tail_sample_errors: z.boolean().optional(),
    exporter: z.object({
      enabled: z.boolean().optional(),
      endpoint: z.string().trim().max(500).optional(),
      timeout_ms: z.number().int().min(100).max(60_000).optional(),
      batch_size: z.number().int().min(1).max(10_000).optional(),
      flush_interval_seconds: z.number().int().min(1).max(3600).optional(),
    }).strict().optional(),
    retention_days: z.number().int().min(1).max(365).optional(),
    max_buffer_spans: z.number().int().min(10).max(100_000).optional(),
    config_refresh_seconds: z.number().int().min(5).max(3600).optional(),
    red: z.object({ enabled: z.boolean().optional() }).strict().optional(),
    slo: z.object({
      enabled: z.boolean().optional(),
      evaluation_interval_minutes: z.number().int().min(1).max(1440).optional(),
      window_hours: z.number().int().min(1).max(720).optional(),
      fast_window_minutes: z.number().int().min(5).max(1440).optional(),
      slow_window_hours: z.number().int().min(1).max(168).optional(),
      availability_target_percent: z.number().min(50).max(99.999).optional(),
      p95_target_ms: z.number().int().min(10).max(600_000).optional(),
      job_success_target_percent: z.number().min(50).max(99.999).optional(),
      connector_freshness_target_percent: z.number().min(50).max(99.999).optional(),
      connector_max_age_hours: z.number().int().min(1).max(720).optional(),
      min_samples: z.number().int().min(1).max(1_000_000).optional(),
      burn_warning_threshold: z.number().min(0.1).max(100).optional(),
      burn_breach_threshold: z.number().min(0.1).max(1000).optional(),
      alert_repeat_hours: z.number().int().min(1).max(720).optional(),
      notify_admins: z.boolean().optional(),
      emit_outbox_events: z.boolean().optional(),
    }).strict().optional(),
    correlation: z.object({
      propagate_traceparent: z.boolean().optional(),
      link_request_id: z.boolean().optional(),
    }).strict().optional(),
  }).strict(),
}).strict();
const evaluateBody = z.object({ reason }).strict();

/**
 * Item 79 runtime: owns the span buffer + flush (database store through the
 * signed otel_flush door, OTLP/HTTP JSON export when configured), the RED
 * snapshot, and the SLO burn-rate evaluator loop. It owns no second store
 * and no second settings door: settings are the one registry key
 * observability.otel_slo written through the settings engine, observations
 * come from api_perf_samples / job_runs / durable_jobs / pmo_connectors,
 * alerts go through notify_admins + the Automation Tower read model, and
 * slo.* events enter the one automation outbox. Feature flag OFF by
 * default; the slo_evaluator loop is seeded OFF and fail-closed, so both
 * switches must be turned on by an admin before anything evaluates.
 * Exporter auth headers are read from OTEL_EXPORTER_OTLP_HEADERS in the
 * server environment at export time and are never stored or displayed.
 */
@Injectable()
export class ObservabilityService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Observability');
  private cfg: OtelSettings = OTEL_DEFAULTS;
  private cfgLoadedAt = 0;
  private buffer: SpanRecord[] = [];
  private timer: NodeJS.Timeout | null = null;
  private evalTimer: NodeJS.Timeout | null = null;
  private flushing = false;
  private lastEvalAt = 0;
  private lastPurgeAt = 0;
  droppedSpans = 0;
  droppedExports = 0;

  constructor(
    private readonly db: DbService,
    private readonly door: DbCallService,
    private readonly access: AccessService,
    private readonly settingsEngine: SettingsEngineService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    setOtelRuntime(this.cfg, (spans) => this.enqueueSpans(spans));
    void this.refreshConfig(true);
    this.scheduleFlush();
    if (this.config.jobsEnabled) {
      // Tick every minute; the settings interval decides when an evaluation
      // is due, gated() enforces the registry switch + single-operation lock.
      this.evalTimer = setInterval(() => void this.maybeEvaluate(), 60_000);
      this.evalTimer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.evalTimer) clearInterval(this.evalTimer);
    this.timer = null;
    this.evalTimer = null;
    setOtelRuntime(OTEL_DEFAULTS, null);
  }

  settings(): OtelSettings {
    if (Date.now() - this.cfgLoadedAt > this.cfg.config_refresh_seconds * 1000) {
      void this.refreshConfig();
    }
    return this.cfg;
  }

  async refreshConfig(force = false): Promise<OtelSettings> {
    if (!force && Date.now() - this.cfgLoadedAt <= this.cfg.config_refresh_seconds * 1000) {
      return this.cfg;
    }
    this.cfgLoadedAt = Date.now();
    try {
      const j = await this.door.clientResult<unknown>(Prisma.sql`SELECT otel_cfg() AS r`);
      this.cfg = normalizeOtelSettings(j);
    } catch {
      /* shipped defaults (flag OFF) stand until migration 999698 is applied */
    }
    setOtelRuntime(this.cfg, (spans) => this.enqueueSpans(spans));
    return this.cfg;
  }

  private enqueueSpans(spans: SpanRecord[]): void {
    for (const span of spans) {
      if (this.buffer.length >= this.cfg.max_buffer_spans) {
        this.buffer.shift();
        this.droppedSpans += 1;
      }
      this.buffer.push(span);
    }
    if (this.buffer.length >= this.cfg.exporter.batch_size) void this.flush();
  }

  private scheduleFlush(): void {
    if (this.timer) clearTimeout(this.timer);
    const delay = Math.max(1, this.cfg.exporter.flush_interval_seconds) * 1000;
    this.timer = setTimeout(() => {
      void this.flush().finally(() => this.scheduleFlush());
    }, delay);
    this.timer.unref();
  }

  /**
   * Flush buffered spans to the database store and, when configured, to the
   * OTLP collector (traces + RED metrics). Never throws and never blocks a
   * request: a failed flush drops the batch, counted, like api perf.
   */
  async flush(): Promise<number> {
    if (this.flushing || !this.buffer.length) return 0;
    this.flushing = true;
    const spans = this.buffer;
    this.buffer = [];
    try {
      const payload = JSON.stringify({ spans });
      const n = await this.door.clientTransaction(async (tx) => {
        await applyContext(tx, jobContext('otel_flush'));
        const rows = await this.door.rowsIn<{ n: number }>(tx,
          Prisma.sql`SELECT otel_record_batch(${payload}::jsonb) AS n`);
        return Number(rows[0]?.n ?? 0);
      }, { maxWait: 10_000, timeout: 60_000 });
      if (this.cfg.exporter.enabled && this.cfg.exporter.endpoint) {
        await this.exportOtlp(spans);
      }
      if (Date.now() - this.lastPurgeAt > 24 * 3600_000) {
        this.lastPurgeAt = Date.now();
        await this.door.clientTransaction(async (tx) => {
          await applyContext(tx, jobContext('otel_flush'));
          await this.door.rowsIn(tx, Prisma.sql`SELECT otel_purge() AS n`);
        }).catch(() => undefined);
      }
      return n;
    } catch (e) {
      this.droppedSpans += spans.length;
      this.log.warn(`otel flush dropped ${spans.length} spans: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      return 0;
    } finally {
      this.flushing = false;
    }
  }

  private async exportOtlp(spans: SpanRecord[]): Promise<void> {
    const base = this.cfg.exporter.endpoint;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // Sealed by environment: header values never enter settings, logs or UI,
    // and travel only over TLS or to a loopback collector (SSRF/secret guard).
    const envHeaders = exporterMayReceiveEnvHeaders(base)
      ? (process.env.OTEL_EXPORTER_OTLP_HEADERS ?? '') : '';
    for (const pair of envHeaders.split(',')) {
      const eq = pair.indexOf('=');
      if (eq > 0) headers[pair.slice(0, eq).trim().toLowerCase()] = pair.slice(eq + 1).trim();
    }
    const post = async (path: string, body: unknown): Promise<void> => {
      const res = await fetch(`${base}${path}`, {
        method: 'POST', headers, body: JSON.stringify(body), redirect: 'error',
        signal: AbortSignal.timeout(this.cfg.exporter.timeout_ms),
      });
      if (!res.ok) throw new Error(`OTLP export ${path} answered ${res.status}`);
    };
    try {
      await post('/v1/traces', otlpTracePayload(spans, this.cfg));
      await post('/v1/metrics', otlpMetricsPayload(red.snapshot(), this.cfg, Date.now()));
    } catch (e) {
      this.droppedExports += 1;
      this.log.warn(`otel export failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }

  private async maybeEvaluate(): Promise<void> {
    try {
      const cfg = await this.refreshConfig();
      if (!cfg.enabled || !cfg.slo.enabled) return;
      if (Date.now() - this.lastEvalAt < cfg.slo.evaluation_interval_minutes * 60_000) return;
      this.lastEvalAt = Date.now();
      await gated(this.db, 'slo_evaluator', () => this.evaluate('slo_evaluator'));
    } catch (e) {
      this.log.warn(`slo evaluation failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }

  /**
   * One evaluation pass over every SLO: observations from the owning tables,
   * burn-rate state from the tested pure evaluator, then the database door
   * persists the transition, alerts and emits the outbox event exactly once.
   */
  async evaluate(origin: string): Promise<Record<string, unknown>> {
    if (isSloEcho(origin, '')) return { status: 'echo_suppressed' };
    const cfg = await this.refreshConfig();
    if (!cfg.enabled || !cfg.slo.enabled) return { status: 'disabled', evaluations: [] };
    const observed = await this.door.jsonInOwnTransaction<{ observations: SloObservation[] }>(
      (tx) => applyContext(tx, jobContext('slo_evaluator')),
      Prisma.sql`SELECT slo_observations_json() AS j`);
    const evaluations = [];
    for (const obs of observed.observations ?? []) {
      const ev = evaluateSlo(obs, cfg.slo);
      const recorded = await this.door.jsonInOwnTransaction<Record<string, unknown>>(
        (tx) => applyContext(tx, jobContext('slo_evaluator')),
        Prisma.sql`SELECT slo_record_evaluation(${JSON.stringify({
          ...ev,
          detail: {
            window_hours: cfg.slo.window_hours,
            fast_window_minutes: cfg.slo.fast_window_minutes,
            slow_window_hours: cfg.slo.slow_window_hours,
            min_samples: cfg.slo.min_samples,
            origin,
          },
        })}::jsonb) AS j`);
      evaluations.push({ ...ev, recorded });
    }
    return { status: 'ok', evaluations };
  }

  /** GET /settings/observability — settings, readiness, SLO state, RED, traces. */
  async dashboard(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    const cfg = await this.refreshConfig();
    const data = await this.door.json<Record<string, unknown>>(
      Prisma.sql`SELECT otel_dashboard_json() AS j`);
    return {
      ...data,
      settings: cfg,
      readiness: otelReadiness(cfg),
      red: red.snapshot(),
      buffer: { buffered_spans: this.buffer.length, dropped_spans: this.droppedSpans, dropped_exports: this.droppedExports },
    };
  }

  /** The burn-rate section of the Automation Control Tower read model. */
  async towerSection(): Promise<Record<string, unknown>> {
    try {
      const data = await this.door.json<{
        settings: OtelSettings; slo: unknown[]; counts: Record<string, number>;
      }>(Prisma.sql`SELECT otel_dashboard_json() AS j`);
      const cfg = normalizeOtelSettings(data.settings);
      return {
        enabled: cfg.enabled,
        slo_enabled: cfg.slo.enabled,
        // Screen activation door (item 39): the exporter link and sample
        // rate are editable on the Automation screen through the existing
        // PUT /settings/observability/settings; auth headers stay sealed
        // in the server environment and are never part of this read model.
        exporter: { enabled: cfg.exporter.enabled, endpoint: cfg.exporter.endpoint },
        sample_rate_percent: cfg.sample_rate_percent,
        readiness: otelReadiness(cfg),
        slo: data.slo ?? [],
        open_alerts: data.counts?.slo_open_alerts ?? 0,
        dlq_durable_dead: data.counts?.dlq_durable_dead ?? 0,
        dlq_outbox_dead: data.counts?.dlq_outbox_dead ?? 0,
      };
    } catch {
      return { enabled: false, slo_enabled: false, exporter: { enabled: false, endpoint: '' }, sample_rate_percent: 10, readiness: { ready: false, problems: ['unavailable'] }, slo: [], open_alerts: 0 };
    }
  }

  /** GET /settings/observability/traces/:traceId — one trace, links resolved. */
  async trace(auth: AuthContext, traceId: string) {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    if (!/^[0-9a-f]{32}$/.test(traceId)) {
      throw problems.validation([{ path: '/trace_id', code: 'invalid', message: 'A trace id is 32 lowercase hex characters.' }]);
    }
    return this.door.json(Prisma.sql`SELECT otel_trace_json(${traceId}::text) AS j`);
  }

  /**
   * PUT /settings/observability/settings — partial body merged over the
   * current value, readiness checked before the flag may turn on, written
   * through the one settings-engine door (audit + step-up declared in the
   * registry; rollback is the engine's own door back to the default).
   */
  async setSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(settingsBody, raw);
    const cur = await this.refreshConfig(true);
    const merged = normalizeOtelSettings({
      ...cur, ...b.settings,
      exporter: { ...cur.exporter, ...(b.settings.exporter ?? {}) },
      red: { ...cur.red, ...(b.settings.red ?? {}) },
      slo: { ...cur.slo, ...(b.settings.slo ?? {}) },
      correlation: { ...cur.correlation, ...(b.settings.correlation ?? {}) },
    });
    if (merged.enabled) {
      const readiness = otelReadiness(merged);
      if (!readiness.ready) {
        throw problems.validation(readiness.problems.map((p) => ({
          path: '/settings', code: 'not_ready', message: `Not ready to enable: ${p}.`,
        })));
      }
    }
    await this.settingsEngine.save(auth,
      { key: 'observability.otel_slo', scope: 'global', value: merged, reason: b.reason }, undefined);
    this.cfg = merged;
    this.cfgLoadedAt = Date.now();
    setOtelRuntime(this.cfg, (spans) => this.enqueueSpans(spans));
    return this.dashboard(auth);
  }

  /** POST /settings/observability/evaluate — audited manual evaluation. */
  async evaluateNow(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(evaluateBody, raw);
    await this.door.json(Prisma.sql`
      SELECT log_audit_write('slo_evaluate_now', 'slo_state', NULL, NULL,
        ${JSON.stringify({ by: auth.user.id })}::jsonb, ${b.reason}::text) AS j`);
    return this.evaluate('manual');
  }

  buffered(): { spans: number } {
    return { spans: this.buffer.length };
  }
}
