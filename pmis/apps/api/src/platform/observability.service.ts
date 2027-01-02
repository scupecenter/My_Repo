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
import { requestPinnedHttpOrHttps, resolvePinnedUrl } from '../common/pinned-https';
import { makeVault } from '../common/secret-vault';
import { privateDestinationTransport } from '../common/private-destinations';
import type { PinnedTransportOptions } from '../common/pinned-https';
import { SettingsEngineService } from './settings-engine.service';
import { DbDoorService } from './db-door';
import {
  OTEL_DEFAULTS, dedupeSpans, evaluateSlo, exporterFingerprint, exporterMayReceiveSecret, isSloEcho, safeExporterEndpoint,
  normalizeOtelSettings, otelReadiness, otlpExportRetryBackoffSeconds,
  otlpExportRetryDedupeKey, otlpLogsPayload, otlpMetricsPayload, otlpTracePayload,
  red, setOtelRuntime,
  type OtelSettings, type SloObservation, type SpanRecord,
} from '../common/otel-trace';
import { encodeOtlpGrpcLogs, encodeOtlpGrpcMetrics, encodeOtlpGrpcTraces, exportOtlpGrpc } from './otlp-grpc';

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
      protocol: z.enum(['http/json', 'grpc']).optional(),
      logs_enabled: z.boolean().optional(),
      timeout_ms: z.number().int().min(100).max(60_000).optional(),
      batch_size: z.number().int().min(1).max(10_000).optional(),
      flush_interval_seconds: z.number().int().min(1).max(3600).optional(),
      allow_private_endpoint: z.boolean().optional(),
      auth_header_name: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/).optional(),
      max_attempts: z.number().int().min(1).max(10).optional(),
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
    field_map: z.record(z.string().max(81), z.string().max(81)).optional(),
    conflict_policy: z.enum(['keep_first', 'newest_wins']).optional(),
  }).strict(),
}).strict();
const evaluateBody = z.object({ reason }).strict();
const testConnectionBody = z.object({
  reason,
  endpoint: z.string().trim().max(500).optional(),
  protocol: z.enum(['http/json', 'grpc']).optional(),
  logs_enabled: z.boolean().optional(),
  allow_private_endpoint: z.boolean().optional(),
  /** Draft secret for this probe only; never stored, never returned. */
  secret: z.string().min(1).max(4000).optional(),
}).strict();
const exporterSecretBody = z.object({
  reason,
  secret: z.string().min(1).max(4000).optional(),
  clear: z.boolean().optional(),
}).strict().refine((b) => Boolean(b.secret) !== Boolean(b.clear),
  { message: 'Provide exactly one of secret or clear.' });
const OTLP_EXPORT_OUTBOX_SOURCE = 'observability';
const OTLP_EXPORT_OUTBOX_EVENT = 'otlp_export_retry';

/** A retry that can never succeed under current settings; dead-letter at once. */
class OtlpRetryRefused extends Error {}

/**
 * Item 79 runtime: owns the span buffer + flush (database store through the
 * signed otel_flush door, OTLP/HTTP JSON export when configured), the RED
 * snapshot, and the SLO burn-rate evaluator loop. It owns no second store
 * and no second settings door: settings are the one registry key
 * observability.otel_slo written through the settings engine, observations
 * come from api_perf_samples / job_runs / pmo_connectors,
 * alerts go through notify_admins + the Automation Tower read model, and
 * slo.* events enter the one automation outbox. Feature flag OFF by
 * default; the slo_evaluator loop is seeded OFF and fail-closed, so both
 * switches must be turned on by an admin before anything evaluates.
 * The exporter secret is entered on the Automation screen, sealed with the
 * one secret vault (common/secret-vault) behind a definer door, and never
 * returned by any read model; there is no environment fallback (package 40).
 * Every export and test-connection probe resolves
 * once and connects only to the validated addresses (common/pinned-https):
 * private collectors need the explicit allow_private_endpoint opt-in and
 * metadata/link-local targets are always refused. A failed export batch
 * is enqueued on the one automation_event_outbox (source 'observability',
 * event 'otlp_export_retry'; retry with backoff, then the dead letter in
 * the same row) instead of being dropped. No second queue exists: this
 * service is that partition's only consumer, claiming due rows on the
 * flush tick through the otel_export_retry_* definer doors.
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
  private drainingRetries = false;
  private lastEvalAt = 0;
  private lastPurgeAt = 0;
  droppedSpans = 0;
  droppedExports = 0;

  constructor(
    private readonly db: DbService,
    private readonly door: DbCallService,
    private readonly dbDoor: DbDoorService,
    private readonly access: AccessService,
    private readonly settingsEngine: SettingsEngineService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    setOtelRuntime(this.cfg, (spans) => this.enqueueSpans(spans));
    void this.drainExportRetries();
    void this.refreshConfig(true);
    this.scheduleFlush();
    if (this.config.jobsEnabled) {
      // Tick every minute; the settings interval decides when an evaluation
      // is due, gated() enforces the registry switch + single-operation lock.
      this.scheduleEvaluate();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.evalTimer) clearTimeout(this.evalTimer);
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

  private scheduleEvaluate(): void {
    if (this.evalTimer) clearTimeout(this.evalTimer);
    this.evalTimer = setTimeout(() => {
      void this.maybeEvaluate().finally(() => this.scheduleEvaluate());
    }, 60_000);
    this.evalTimer.unref();
  }

  private enqueueSpans(spans: SpanRecord[]): void {
    for (const span of dedupeSpans(spans, this.cfg.conflict_policy ?? 'keep_first')) {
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
      void this.flush()
        .then(() => this.drainExportRetries())
        .finally(() => this.scheduleFlush());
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
        }).catch((err) => { console.warn('observability.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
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

  /** The sealed exporter secret, decrypted in memory only. Null when none is stored. */
  private async sealedSecret(auth?: AuthContext): Promise<string | null> {
    const read = async (): Promise<string | null> => {
      const rows = auth
        ? await this.door.rows<{ e: string | null }>(
            Prisma.sql`SELECT otel_exporter_secret_envelope() AS e`)
        : await this.door.clientTransaction(async (tx) => {
            await applyContext(tx, jobContext('otel_flush'));
            return this.door.rowsIn<{ e: string | null }>(tx,
              Prisma.sql`SELECT otel_exporter_secret_envelope() AS e`);
          });
      return rows[0]?.e ?? null;
    };
    const envelope = await read().catch((err) => { console.warn('observability.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return null; });
    if (!envelope) return null;
    return makeVault(this.config.fileEnc).decrypt('observability.otel_exporter', envelope);
  }

  /** Headers for one export/probe. The secret travels only over TLS or to loopback. */
  private async exporterHeaders(
    cfg: OtelSettings, draftSecret?: string, auth?: AuthContext,
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const secret = draftSecret ?? await this.sealedSecret(auth);
    if (secret) {
      if (!exporterMayReceiveSecret(cfg.exporter.endpoint)) {
        throw new Error('exporter secret refused over cleartext to a remote collector');
      }
      headers[cfg.exporter.auth_header_name] = secret;
      return headers;
    }
    return headers;
  }

  /** INT-04: the admin-approved private destination row for this collector
   * (kind 'otel'), or undefined; metadata/link-local stay refused in pinned-https. */
  private async privateTransport(url: string): Promise<PinnedTransportOptions | undefined> {
    const rows = await this.dbDoor.clientRows<{ value: unknown }>(
      Prisma.sql`SELECT value FROM settings WHERE key = 'security.private_destinations'`)
      .catch(() => [] as { value: unknown }[]);
    return privateDestinationTransport(rows[0]?.value, url, 'otel', new Date(),
      (enc) => { try { return makeVault(this.config.fileEnc).decrypt('security.private_destination_mtls', enc); } catch { return null; } });
  }

  /** One pinned POST to the collector; throws with the HTTP status on refusal. */
  private async postPinned(
    cfg: OtelSettings, path: string, body: string, headers: Record<string, string>,
  ): Promise<number> {
    const transport = await this.privateTransport(`${cfg.exporter.endpoint}${path}`);
    const resolved = await resolvePinnedUrl(`${cfg.exporter.endpoint}${path}`, {
      allowHttp: true, allowPrivate: cfg.exporter.allow_private_endpoint,
      allowPrivateHosts: transport?.allowPrivateHosts,
    });
    if ('error' in resolved) throw new Error(`OTLP endpoint refused: ${resolved.error}`);
    const status = await requestPinnedHttpOrHttps(resolved.target, {
      method: 'POST', headers, body, timeoutMs: cfg.exporter.timeout_ms,
      ca: transport?.ca, mtls: transport?.mtls,
    });
    if (status < 200 || status >= 300) throw new Error(`OTLP export ${path} answered ${status}`);
    return status;
  }

  private async exportBodies(cfg: OtelSettings, traces: string, metrics: string, logs?: string): Promise<void> {
    const headers = await this.exporterHeaders(cfg);
    await this.postPinned(cfg, '/v1/traces', traces, headers);
    await this.postPinned(cfg, '/v1/metrics', metrics, headers);
    if (logs && cfg.exporter.logs_enabled) await this.postPinned(cfg, '/v1/logs', logs, headers);
  }

  /** OTLP/gRPC export of one batch to the pinned collector (package 40). */
  private async exportGrpc(cfg: OtelSettings, spans: SpanRecord[]): Promise<void> {
    const transport = await this.privateTransport(cfg.exporter.endpoint);
    const resolved = await resolvePinnedUrl(cfg.exporter.endpoint, {
      allowHttp: true, allowPrivate: cfg.exporter.allow_private_endpoint,
      allowPrivateHosts: transport?.allowPrivateHosts,
    });
    if ('error' in resolved) throw new Error(`OTLP gRPC endpoint refused: ${resolved.error}`);
    const headers = await this.exporterHeaders(cfg);
    delete headers['content-type'];
    const send = async (kind: 'traces' | 'metrics' | 'logs', message: Buffer) => {
      const status = await exportOtlpGrpc(resolved.target, kind, message, headers, cfg.exporter.timeout_ms);
      if (status !== 0) throw new Error(`OTLP gRPC ${kind} answered grpc-status ${status}`);
    };
    await send('traces', encodeOtlpGrpcTraces(spans, cfg));
    await send('metrics', encodeOtlpGrpcMetrics(red.snapshot(), cfg, Date.now()));
    if (cfg.exporter.logs_enabled) await send('logs', encodeOtlpGrpcLogs(spans, cfg));
  }

  /**
   * Export one batch; on failure the exact bodies enter the one
   * automation_event_outbox as an observability/otlp_export_retry
   * occurrence (dedupe by body hash, backoff retry, then the dead letter
   * in the same row) — never silently dropped, never a second queue.
   */
  private async exportOtlp(spans: SpanRecord[]): Promise<void> {
    const traces = JSON.stringify(otlpTracePayload(spans, this.cfg));
    const metrics = JSON.stringify(otlpMetricsPayload(red.snapshot(), this.cfg, Date.now()));
    const logs = JSON.stringify(otlpLogsPayload(spans, this.cfg));
    try {
      if (this.cfg.exporter.protocol === 'grpc') await this.exportGrpc(this.cfg, spans);
      else await this.exportBodies(this.cfg, traces, metrics, logs);
    } catch (e) {
      try {
        const subject = {
          subject_id: `${OTLP_EXPORT_OUTBOX_SOURCE}:${OTLP_EXPORT_OUTBOX_EVENT}`,
          traces, metrics, logs, spans,
          max_attempts: this.cfg.exporter.max_attempts,
        };
        await this.door.jobCall('otel_flush', Prisma.sql`
          SELECT otel_export_retry_enqueue(
            ${otlpExportRetryDedupeKey(traces, metrics, logs)}::text,
            ${JSON.stringify(subject)}::jsonb) AS j`);
        this.log.warn(`otel export failed, queued on the automation outbox for retry: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      } catch {
        this.droppedExports += 1;
        this.log.warn('otel export failed and could not be queued; batch dropped, counted');
      }
    }
  }

  /**
   * The automation-outbox consumer for observability/otlp_export_retry:
   * claim due rows through the definer door (lease + attempt counted
   * there), re-export under current settings, then complete (payload
   * scrubbed) or fail (backoff, or dead-letter in the same row) through
   * the doors. Runs on bootstrap and every flush tick; one drain at a
   * time in this process, SKIP LOCKED across processes.
   */
  async drainExportRetries(): Promise<number> {
    if (this.drainingRetries) return 0;
    this.drainingRetries = true;
    try {
      const claimed = await this.door.jobCall<Array<{
        id: string; attempts: number; subject: Record<string, unknown>;
      }>>('otel_flush', Prisma.sql`SELECT otel_export_retry_claim(${10}::int) AS j`)
        .catch(() => [] as Array<{ id: string; attempts: number; subject: Record<string, unknown> }>);
      for (const row of claimed ?? []) {
        try {
          await this.retryExport(row.subject);
          await this.door.jobCall('otel_flush', Prisma.sql`
            SELECT otel_export_retry_complete(${row.id}::uuid) AS j`);
        } catch (e) {
          const refused = e instanceof OtlpRetryRefused;
          const message = (e instanceof Error ? e.message : 'unknown').slice(0, 500);
          await this.door.jobCall('otel_flush', Prisma.sql`
            SELECT otel_export_retry_fail(${row.id}::uuid, ${message}::text,
              ${refused}::boolean,
              ${otlpExportRetryBackoffSeconds(row.attempts)}::int) AS j`)
            .catch((err) => { console.warn('observability.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
        }
      }
      return (claimed ?? []).length;
    } finally {
      this.drainingRetries = false;
    }
  }

  /** Re-export one claimed outbox batch under current settings. */
  private async retryExport(payload: Record<string, unknown>): Promise<{ ok: true }> {
    const cfg = await this.refreshConfig(true);
    if (!cfg.exporter.enabled || !cfg.exporter.endpoint) {
      throw new OtlpRetryRefused('OTLP exporter disabled or endpoint cleared');
    }
    const traces = typeof payload.traces === 'string' ? payload.traces : '';
    const metrics = typeof payload.metrics === 'string' ? payload.metrics : '';
    const logs = typeof payload.logs === 'string' ? payload.logs : undefined;
    if (!traces || !metrics) throw new OtlpRetryRefused('OTLP export payload incomplete');
    if (cfg.exporter.protocol === 'grpc' && Array.isArray(payload.spans)) {
      await this.exportGrpc(cfg, payload.spans as SpanRecord[]);
    } else {
      await this.exportBodies(cfg, traces, metrics, logs);
    }
    return { ok: true };
  }

  /**
   * POST /settings/observability/test-connection — pinned probe of the
   * draft or stored collector with the draft or sealed secret. The result
   * classifies ok/auth_failed/unreachable/provider_error/not_configured
   * and never contains the secret or the collector body.
   */
  async testConnection(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(testConnectionBody, raw);
    const started = Date.now();
    const cur = await this.refreshConfig(true);
    const endpoint = safeExporterEndpoint(b.endpoint ?? cur.exporter.endpoint);
    const cfg: OtelSettings = {
      ...cur,
      exporter: {
        ...cur.exporter, endpoint,
        protocol: b.protocol ?? cur.exporter.protocol,
        logs_enabled: b.logs_enabled ?? cur.exporter.logs_enabled,
        allow_private_endpoint: b.allow_private_endpoint ?? cur.exporter.allow_private_endpoint,
      },
    };
    const done = async (status: string, httpStatus: number | null, detail: string) => {
      await this.door.json(Prisma.sql`
        SELECT log_audit_write('otel_test_connection', 'slo_state', NULL, NULL,
          ${JSON.stringify({ by: auth.user.id, status, http_status: httpStatus })}::jsonb,
          ${b.reason}::text) AS j`).catch((err) => { console.warn('observability.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
      return {
        status, http_status: httpStatus, detail,
        protocol: cfg.exporter.protocol,
        config_fingerprint: exporterFingerprint(cfg),
        latency_ms: Math.max(0, Date.now() - started),
        checked_at: new Date().toISOString(),
        secret_configured: Boolean(b.secret) || Boolean(await this.sealedSecret(auth).catch((err) => { console.warn('observability.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return null; })),
      };
    };
    if (!endpoint) return done('not_configured', null, 'No safe collector endpoint is configured.');
    try {
      const headers = await this.exporterHeaders(cfg, b.secret, auth);
      if (cfg.exporter.protocol === 'grpc') {
        const transport = await this.privateTransport(endpoint);
        const resolved = await resolvePinnedUrl(endpoint, {
          allowHttp: true, allowPrivate: cfg.exporter.allow_private_endpoint,
          allowPrivateHosts: transport?.allowPrivateHosts,
        });
        if ('error' in resolved) throw new Error(`OTLP gRPC endpoint refused: ${resolved.error}`);
        const grpcHeaders = { ...headers };
        delete grpcHeaders['content-type'];
        const grpcStatus = await exportOtlpGrpc(resolved.target, 'traces',
          encodeOtlpGrpcTraces([], cfg), grpcHeaders, cfg.exporter.timeout_ms);
        if (grpcStatus === 16) return done('auth_failed', null, 'The collector rejected the exporter secret.');
        if (grpcStatus !== 0) return done('provider_error', null, `The collector answered grpc-status ${grpcStatus}.`);
        return done('ok', null, 'The collector accepted the gRPC connection test.');
      }
      const status = await this.postPinned(cfg, '/v1/traces',
        JSON.stringify({ resourceSpans: [] }), headers);
      return done('ok', status, 'The collector accepted the connection test.');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'unknown';
      const m = /answered (\d{3})/.exec(msg);
      if (m && (m[1] === '401' || m[1] === '403')) {
        return done('auth_failed', Number(m[1]), 'The collector rejected the exporter secret.');
      }
      if (m) return done('provider_error', Number(m[1]), `The collector answered ${m[1]}.`);
      if (msg.includes('refused')) return done('unreachable', null, msg);
      return done('unreachable', null, 'The collector could not be reached (DNS, TLS or timeout).');
    }
  }

  /**
   * POST /settings/observability/exporter-secret — seal a screen-entered
   * secret with the one vault, or clear it. Only configured/not is ever
   * returned; the envelope lives behind the definer door.
   */
  async setExporterSecret(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(exporterSecretBody, raw);
    if (b.clear) {
      await this.door.json(Prisma.sql`
        SELECT otel_exporter_secret_clear(${b.reason}::text) AS j`);
      return { secret_configured: false };
    }
    const envelope = makeVault(this.config.fileEnc)
      .encrypt('observability.otel_exporter', b.secret as string);
    await this.door.json(Prisma.sql`
      SELECT otel_exporter_secret_set(${envelope}::text, ${b.reason}::text) AS j`);
    return { secret_configured: true };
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
        exporter: {
          enabled: cfg.exporter.enabled, endpoint: cfg.exporter.endpoint,
          protocol: cfg.exporter.protocol, logs_enabled: cfg.exporter.logs_enabled,
          allow_private_endpoint: cfg.exporter.allow_private_endpoint,
          auth_header_name: cfg.exporter.auth_header_name,
          max_attempts: cfg.exporter.max_attempts,
          config_fingerprint: exporterFingerprint(cfg),
        },
        exporter_secret_configured: Boolean(
          (data as { exporter_secret?: { configured?: boolean } }).exporter_secret?.configured),
        sample_rate_percent: cfg.sample_rate_percent,
        readiness: otelReadiness(cfg),
        slo: data.slo ?? [],
        open_alerts: data.counts?.slo_open_alerts ?? 0,
        dlq_durable_dead: data.counts?.dlq_durable_dead ?? 0,
        dlq_outbox_dead: data.counts?.dlq_outbox_dead ?? 0,
      };
    } catch {
      return { enabled: false, slo_enabled: false, exporter: { enabled: false, endpoint: '', protocol: 'http/json', logs_enabled: true, allow_private_endpoint: false, auth_header_name: 'authorization', max_attempts: 5, config_fingerprint: exporterFingerprint(OTEL_DEFAULTS) }, exporter_secret_configured: false, sample_rate_percent: 10, readiness: { ready: false, problems: ['unavailable'] }, slo: [], open_alerts: 0 };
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
    if (merged.exporter.enabled && !merged.exporter.endpoint) {
      throw problems.validation([{
        path: '/settings/exporter/endpoint', code: 'required',
        message: 'The exporter cannot be enabled without a collector endpoint; enter it and run the connection test first.',
      }]);
    }
    if (merged.exporter.enabled
      && exporterFingerprint(merged) !== exporterFingerprint(cur)) {
      // Point 4 gate: any exporter-shape change re-probes the collector in
      // this same save; a failed probe refuses the whole save, so the
      // exporter is never enabled on an untested fingerprint.
      const probe = await this.testConnection(auth, {
        reason: b.reason, endpoint: merged.exporter.endpoint,
        protocol: merged.exporter.protocol, logs_enabled: merged.exporter.logs_enabled,
        allow_private_endpoint: merged.exporter.allow_private_endpoint,
      });
      if (probe.status !== 'ok') {
        throw problems.validation([{
          path: '/settings/exporter', code: 'connection_test_failed',
          message: `The exporter was not enabled: the connection test for this configuration failed (${probe.status}).`,
        }]);
      }
    }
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

  /**
   * DELETE /settings/observability/exporter — full delete (package 40,
   * point 5): exporter disabled, endpoint cleared, sealed secret wiped.
   * Historical spans/SLO rows stay read-only under retention.
   */
  async deleteExporter(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(evaluateBody, raw);
    const cur = await this.refreshConfig(true);
    const merged = normalizeOtelSettings({
      ...cur, exporter: { ...OTEL_DEFAULTS.exporter },
    });
    await this.settingsEngine.save(auth,
      { key: 'observability.otel_slo', scope: 'global', value: merged, reason: b.reason }, undefined);
    await this.door.json(Prisma.sql`
      SELECT otel_exporter_secret_clear(${b.reason}::text) AS j`).catch((err) => { console.warn('observability.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    this.cfg = merged;
    this.cfgLoadedAt = Date.now();
    setOtelRuntime(this.cfg, (spans) => this.enqueueSpans(spans));
    return { deleted: true, exporter: merged.exporter, secret_configured: false };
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

  /**
   * GET /settings/observability/traces?cursor=&limit= — root traces page by
   * page (point 6 pagination, no fixed cap): cursor is the last start_at of
   * the previous page, limit clamps to 1..500, next_cursor null at the end.
   */
  async tracesPage(auth: AuthContext, cursor?: string, limitRaw?: string) {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    const limit = Math.min(500, Math.max(1, Number(limitRaw) || 50));
    const before = cursor && !Number.isNaN(Date.parse(cursor)) ? new Date(cursor).toISOString() : null;
    return this.door.json(Prisma.sql`
      SELECT otel_traces_page(${before}::timestamptz, ${limit}::int) AS j`);
  }

  buffered(): { spans: number } {
    return { spans: this.buffer.length };
  }
}
