import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';

/**
 * Item 79 — OpenTelemetry-compatible tracing + RED metrics + SLO burn-rate,
 * as one layer over the existing health / logs / ops / perf / settings /
 * notifications / SLA / Automation Tower surfaces. No parallel engine and no
 * new dependency: this module speaks the OpenTelemetry wire contracts
 * directly (W3C Trace Context `traceparent` propagation, OTLP/HTTP JSON
 * export, OTel semantic-convention attribute names, RED = Rate/Errors/
 * Duration per operation) so any OTel collector can ingest it, while spans
 * also land in the existing database through the signed job door
 * (migration 999698) for trace lookup beside request_id / job_runs /
 * connectors / the dead letter.
 *
 * The feature flag is OFF by default (`observability.otel_slo.enabled`):
 * until an admin enables it in the settings engine, `withSpan` is a plain
 * pass-through, no span is created, no metric is recorded and no header is
 * added. Settings are declared once in settings_registry (default,
 * where-used, audit, rollback all generated from that declaration).
 */

export interface OtelSettings {
  /** Feature flag. OFF until readiness is proven and an admin turns it on. */
  enabled: boolean;
  service_name: string;
  environment: string;
  sample_rate_percent: number;
  tail_sample_errors: boolean;
  exporter: {
    enabled: boolean;
    /** OTLP/HTTP collector base endpoint, e.g. https://collector:4318. Empty = database store only. */
    endpoint: string;
    protocol: 'http/json' | 'grpc';
    /** Export OTLP logs (one record per span outcome) beside traces/metrics. */
    logs_enabled: boolean;
    timeout_ms: number;
    batch_size: number;
    flush_interval_seconds: number;
    /** Explicit opt-in for a loopback/private on-prem collector (item 39). Metadata/link-local stay refused. */
    allow_private_endpoint: boolean;
    /** Header carrying the sealed exporter secret (never the secret itself). */
    auth_header_name: string;
    /** Durable retry attempts before the export batch dead-letters. */
    max_attempts: number;
  };
  retention_days: number;
  max_buffer_spans: number;
  config_refresh_seconds: number;
  red: { enabled: boolean };
  slo: {
    enabled: boolean;
    evaluation_interval_minutes: number;
    window_hours: number;
    fast_window_minutes: number;
    slow_window_hours: number;
    availability_target_percent: number;
    p95_target_ms: number;
    job_success_target_percent: number;
    connector_freshness_target_percent: number;
    connector_max_age_hours: number;
    min_samples: number;
    burn_warning_threshold: number;
    burn_breach_threshold: number;
    alert_repeat_hours: number;
    notify_admins: boolean;
    emit_outbox_events: boolean;
  };
  correlation: { propagate_traceparent: boolean; link_request_id: boolean };
  /** Custom attribute field mapping (package 40, point 6): local attribute
   * name -> collector attribute name, applied to every exported span/log. */
  field_map: Record<string, string>;
  /** Duplicate span (same trace_id+span_id) conflict policy in the buffer. */
  conflict_policy: 'keep_first' | 'newest_wins';
}

export const OTEL_DEFAULTS: OtelSettings = {
  enabled: false,
  service_name: 'sham-api',
  environment: 'production',
  sample_rate_percent: 10,
  tail_sample_errors: true,
  exporter: {
    enabled: false, endpoint: '', protocol: 'http/json', logs_enabled: true,
    timeout_ms: 5000, batch_size: 512, flush_interval_seconds: 15,
    allow_private_endpoint: false, auth_header_name: 'authorization', max_attempts: 5,
  },
  retention_days: 14,
  max_buffer_spans: 5000,
  config_refresh_seconds: 30,
  red: { enabled: true },
  slo: {
    enabled: true,
    evaluation_interval_minutes: 5,
    window_hours: 24,
    fast_window_minutes: 60,
    slow_window_hours: 6,
    availability_target_percent: 99.9,
    p95_target_ms: 1000,
    job_success_target_percent: 99,
    connector_freshness_target_percent: 95,
    connector_max_age_hours: 48,
    min_samples: 20,
    burn_warning_threshold: 1,
    burn_breach_threshold: 2,
    alert_repeat_hours: 4,
    notify_admins: true,
    emit_outbox_events: true,
  },
  correlation: { propagate_traceparent: true, link_request_id: true },
  field_map: {},
  conflict_policy: 'keep_first',
};

const clamp = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : dflt;
  return Math.min(hi, Math.max(lo, n));
};
const bool = (v: unknown, dflt: boolean): boolean => (typeof v === 'boolean' ? v : dflt);
const obj = (v: unknown): Record<string, unknown> =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});


/**
 * SSRF guard for the admin-configured OTLP endpoint (item 39 repair inside
 * #4414): an on-prem collector on loopback/private addresses stays usable,
 * but cloud-metadata and link-local targets, embedded credentials and
 * query/fragment smuggling are refused. Returns '' for anything unsafe;
 * readiness then reports the exporter as not ready instead of exporting.
 */
export function safeExporterEndpoint(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  if (u.username || u.password || u.search || u.hash) return '';
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'metadata.google.internal') return '';
  if (/^169\.254\./.test(host) || /^0\./.test(host) || host === '100.100.100.200') return '';
  if (/^fe[89ab][0-9a-f]:/.test(host) || host === 'fd00:ec2::254') return '';
  return u.toString().replace(/\/+$/, '');
}

/** True for a loopback/private collector host (literal or local name); DNS answers are judged again at connect time by the pinned resolver. */
export function isPrivateExporterHost(endpoint: string): boolean {
  try {
    const host = new URL(endpoint).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host === '::1' || /^127\./.test(host) || /^10\./.test(host) ||
      /^192\.168\./.test(host) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host) ||
      /^f[cd][0-9a-f]{2}:/.test(host);
  } catch { return false; }
}

/** The sealed secret (and env headers) travel only over TLS or to a loopback collector, never cleartext to a remote host. */
export function exporterMayReceiveSecret(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return u.protocol === 'https:' || host === 'localhost' || host === '::1' || /^127\./.test(host);
  } catch { return false; }
}


/** Merge an untrusted stored value over the shipped defaults, clamping every knob. Never throws. */
export function normalizeOtelSettings(raw: unknown): OtelSettings {
  const v = obj(raw);
  const ex = obj(v.exporter);
  const red = obj(v.red);
  const slo = obj(v.slo);
  const corr = obj(v.correlation);
  const d = OTEL_DEFAULTS;
  const endpoint = typeof ex.endpoint === 'string' ? ex.endpoint.trim().slice(0, 500) : '';
  return {
    enabled: bool(v.enabled, d.enabled),
    service_name: typeof v.service_name === 'string' && /^[a-z][a-z0-9_.-]{1,63}$/.test(v.service_name)
      ? v.service_name : d.service_name,
    environment: typeof v.environment === 'string' && /^[a-z][a-z0-9_.-]{1,63}$/.test(v.environment)
      ? v.environment : d.environment,
    sample_rate_percent: clamp(v.sample_rate_percent, 0, 100, d.sample_rate_percent),
    tail_sample_errors: bool(v.tail_sample_errors, d.tail_sample_errors),
    exporter: {
      enabled: bool(ex.enabled, d.exporter.enabled),
      endpoint: safeExporterEndpoint(endpoint),
      protocol: ex.protocol === 'grpc' ? 'grpc' : 'http/json',
      logs_enabled: bool(ex.logs_enabled, d.exporter.logs_enabled),
      timeout_ms: clamp(ex.timeout_ms, 100, 60_000, d.exporter.timeout_ms),
      batch_size: clamp(ex.batch_size, 1, 10_000, d.exporter.batch_size),
      flush_interval_seconds: clamp(ex.flush_interval_seconds, 1, 3600, d.exporter.flush_interval_seconds),
      allow_private_endpoint: bool(ex.allow_private_endpoint, d.exporter.allow_private_endpoint),
      auth_header_name: typeof ex.auth_header_name === 'string' &&
        /^[a-z][a-z0-9-]{0,63}$/.test(ex.auth_header_name.toLowerCase())
        ? ex.auth_header_name.toLowerCase() : d.exporter.auth_header_name,
      max_attempts: clamp(ex.max_attempts, 1, 10, d.exporter.max_attempts),
    },
    retention_days: clamp(v.retention_days, 1, 365, d.retention_days),
    max_buffer_spans: clamp(v.max_buffer_spans, 10, 100_000, d.max_buffer_spans),
    config_refresh_seconds: clamp(v.config_refresh_seconds, 5, 3600, d.config_refresh_seconds),
    red: { enabled: bool(red.enabled, d.red.enabled) },
    slo: {
      enabled: bool(slo.enabled, d.slo.enabled),
      evaluation_interval_minutes: clamp(slo.evaluation_interval_minutes, 1, 1440, d.slo.evaluation_interval_minutes),
      window_hours: clamp(slo.window_hours, 1, 720, d.slo.window_hours),
      fast_window_minutes: clamp(slo.fast_window_minutes, 5, 1440, d.slo.fast_window_minutes),
      slow_window_hours: clamp(slo.slow_window_hours, 1, 168, d.slo.slow_window_hours),
      availability_target_percent: clamp(slo.availability_target_percent, 50, 99.999, d.slo.availability_target_percent),
      p95_target_ms: clamp(slo.p95_target_ms, 10, 600_000, d.slo.p95_target_ms),
      job_success_target_percent: clamp(slo.job_success_target_percent, 50, 99.999, d.slo.job_success_target_percent),
      connector_freshness_target_percent: clamp(slo.connector_freshness_target_percent, 50, 99.999, d.slo.connector_freshness_target_percent),
      connector_max_age_hours: clamp(slo.connector_max_age_hours, 1, 720, d.slo.connector_max_age_hours),
      min_samples: clamp(slo.min_samples, 1, 1_000_000, d.slo.min_samples),
      burn_warning_threshold: clamp(slo.burn_warning_threshold, 0.1, 100, d.slo.burn_warning_threshold),
      burn_breach_threshold: clamp(slo.burn_breach_threshold, 0.1, 1000, d.slo.burn_breach_threshold),
      alert_repeat_hours: clamp(slo.alert_repeat_hours, 1, 720, d.slo.alert_repeat_hours),
      notify_admins: bool(slo.notify_admins, d.slo.notify_admins),
      emit_outbox_events: bool(slo.emit_outbox_events, d.slo.emit_outbox_events),
    },
    correlation: {
      propagate_traceparent: bool(corr.propagate_traceparent, d.correlation.propagate_traceparent),
      link_request_id: bool(corr.link_request_id, d.correlation.link_request_id),
    },
    field_map: normaliseFieldMap(v.field_map),
    conflict_policy: v.conflict_policy === 'newest_wins' ? 'newest_wins' : 'keep_first',
  };
}

/** Admin field map, sanitised: safe attribute names only, bounded size. */
export function normaliseFieldMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [k, val] of Object.entries(raw as Record<string, unknown>).slice(0, 100)) {
    if (/^[a-z][a-z0-9_.-]{0,80}$/i.test(k) && typeof val === 'string' &&
        /^[a-z][a-z0-9_.-]{0,80}$/i.test(val)) out[k] = val;
  }
  return out;
}

/** Apply the custom field map to one attribute set (unmapped names pass). */
export function applyFieldMap(
  attrs: Record<string, string | number | boolean>, fieldMap: Record<string, string>,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrs)) out[fieldMap[k] ?? k] = v;
  return out;
}

/**
 * Duplicate-span conflict decision (point 6): one trace_id+span_id keeps one
 * record; keep_first preserves the first outcome, newest_wins replaces it.
 */
export function dedupeSpans(spans: SpanRecord[], policy: 'keep_first' | 'newest_wins'): SpanRecord[] {
  const byKey = new Map<string, SpanRecord>();
  for (const s of spans) {
    const key = `${s.trace_id}:${s.span_id}`;
    if (policy === 'newest_wins' || !byKey.has(key)) byKey.set(key, s);
  }
  return [...byKey.values()];
}

/**
 * Readiness gate for turning the flag on: the settings an admin chose must be
 * internally usable before `enabled` takes effect. An enabled exporter with
 * no endpoint, or a breach threshold below the warning threshold, is not
 * ready — the runtime stays off and the reason is reported, never guessed.
 */
export function otelReadiness(s: OtelSettings): { ready: boolean; problems: string[] } {
  const problems: string[] = [];
  if (s.exporter.enabled && !s.exporter.endpoint) problems.push('exporter_enabled_without_endpoint');
  if (s.exporter.enabled && s.exporter.endpoint && isPrivateExporterHost(s.exporter.endpoint) &&
      !s.exporter.allow_private_endpoint) problems.push('exporter_private_endpoint_not_allowed');
  if (s.slo.burn_breach_threshold < s.slo.burn_warning_threshold) problems.push('burn_breach_below_warning');
  if (s.slo.fast_window_minutes >= s.slo.slow_window_hours * 60) problems.push('fast_window_not_shorter_than_slow');
  if (s.sample_rate_percent === 0 && !s.tail_sample_errors) problems.push('sampling_records_nothing');
  return { ready: problems.length === 0, problems };
}

/* ------------------------------------------------------------------ */
/* W3C Trace Context                                                   */
/* ------------------------------------------------------------------ */

export interface TraceParent { traceId: string; spanId: string; sampled: boolean }

const TRACE_ID = /^[0-9a-f]{32}$/;
const SPAN_ID = /^[0-9a-f]{16}$/;
const ZERO_TRACE = '0'.repeat(32);
const ZERO_SPAN = '0'.repeat(16);

/** Parse a W3C `traceparent` header. Returns null for anything malformed (never throws, never trusts). */
export function parseTraceparent(header: string | string[] | undefined | null): TraceParent | null {
  if (typeof header !== 'string') return null;
  const parts = header.trim().toLowerCase().split('-');
  if (parts.length < 4) return null;
  const [version, traceId, spanId, flags] = parts as [string, string, string, string];
  if (!/^[0-9a-f]{2}$/.test(version) || version === 'ff') return null;
  if (!TRACE_ID.test(traceId) || traceId === ZERO_TRACE) return null;
  if (!SPAN_ID.test(spanId) || spanId === ZERO_SPAN) return null;
  if (!/^[0-9a-f]{2}$/.test(flags)) return null;
  return { traceId, spanId, sampled: (parseInt(flags, 16) & 1) === 1 };
}

export function formatTraceparent(traceId: string, spanId: string, sampled: boolean): string {
  return `00-${traceId}-${spanId}-${sampled ? '01' : '00'}`;
}

export const newTraceId = (): string => {
  let id = randomBytes(16).toString('hex');
  while (id === ZERO_TRACE) id = randomBytes(16).toString('hex');
  return id;
};
export const newSpanId = (): string => {
  let id = randomBytes(8).toString('hex');
  while (id === ZERO_SPAN) id = randomBytes(8).toString('hex');
  return id;
};

/** Deterministic head sampling: the same trace id decides the same way in every process. */
export function sampledByRate(traceId: string, ratePercent: number): boolean {
  if (ratePercent >= 100) return true;
  if (ratePercent <= 0) return false;
  const bucket = parseInt(traceId.slice(0, 8), 16) % 10_000;
  return bucket < ratePercent * 100;
}

/* ------------------------------------------------------------------ */
/* Spans                                                               */
/* ------------------------------------------------------------------ */

export type SpanKind = 'server' | 'client' | 'producer' | 'consumer' | 'internal';
export type SpanStatus = 'ok' | 'error' | 'unset';

export interface SpanLink { kind: 'request' | 'job_run' | 'connector' | 'dlq_item' | 'outbox_event'; id: string }

export interface SpanRecord {
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  name: string;
  kind: SpanKind;
  start_unix_ms: number;
  duration_ms: number;
  status: SpanStatus;
  attributes: Record<string, string | number | boolean>;
  links: SpanLink[];
  request_id: string | null;
  job_run_id: string | null;
  connector_key: string | null;
  dlq_item_id: string | null;
}

export interface SpanOptions {
  kind?: SpanKind;
  attributes?: Record<string, string | number | boolean>;
  links?: SpanLink[];
  requestId?: string | null;
  jobRunId?: string | null;
  connectorKey?: string | null;
  dlqItemId?: string | null;
  /** Remote parent (incoming traceparent, or the context stored with a queued job). */
  remoteParent?: TraceParent | null;
  /** RED series name; defaults to the span name. Set false to skip RED for this span. */
  red?: string | false;
}

interface TraceState {
  traceId: string;
  sampled: boolean;
  requestId: string | null;
  spans: SpanRecord[];
  sawError: boolean;
  rootDone: boolean;
  keep: boolean;
}

interface ActiveSpan {
  trace: TraceState;
  spanId: string;
  name: string;
}

const als = new AsyncLocalStorage<ActiveSpan>();

let runtime: OtelSettings = OTEL_DEFAULTS;
let spanSink: ((spans: SpanRecord[]) => void) | null = null;

/** The service installs the live settings + the buffer sink; defaults keep everything off. */
export function setOtelRuntime(settings: OtelSettings, sink: ((spans: SpanRecord[]) => void) | null): void {
  runtime = settings;
  spanSink = sink;
}

export function otelEnabled(): boolean {
  return runtime.enabled && otelReadiness(runtime).ready;
}

export function currentTrace(): { traceId: string; spanId: string; sampled: boolean; requestId: string | null } | null {
  const a = als.getStore();
  if (!a) return null;
  return { traceId: a.trace.traceId, spanId: a.spanId, sampled: a.trace.sampled, requestId: a.trace.requestId };
}

/** The traceparent to propagate to a downstream call / queued job, or null when tracing is off. */
export function outgoingTraceparent(): string | null {
  if (!otelEnabled() || !runtime.correlation.propagate_traceparent) return null;
  const c = currentTrace();
  return c ? formatTraceparent(c.traceId, c.spanId, c.sampled) : null;
}

function emit(trace: TraceState, spans: SpanRecord[]): void {
  if (!spans.length || !spanSink) return;
  try { spanSink(spans); } catch { /* tracing must never fail the traced work */ }
}

/**
 * Run `fn` inside a span. Request → DB → queue → connector nesting comes from
 * async-local context: a child started inside a parent inherits its trace id
 * and parent span id; a queued job carries the context in its payload and
 * resumes it as a remote parent, so one trace covers the whole path.
 * When the feature flag is off this is an exact pass-through.
 */
export interface SpanHandle {
  setStatus(status: SpanStatus): void;
  setAttribute(key: string, value: string | number | boolean): void;
}

export async function withSpan<T>(
  name: string, opts: SpanOptions, fn: (span: SpanHandle) => Promise<T>,
): Promise<T> {
  if (!otelEnabled()) return fn({ setStatus: () => undefined, setAttribute: () => undefined });
  const parent = als.getStore();
  const isRoot = !parent;
  const trace: TraceState = parent?.trace ?? {
    traceId: opts.remoteParent?.traceId ?? newTraceId(),
    sampled: opts.remoteParent ? opts.remoteParent.sampled : false,
    requestId: opts.requestId ?? null,
    spans: [], sawError: false, rootDone: false, keep: false,
  };
  if (isRoot && !opts.remoteParent) trace.sampled = sampledByRate(trace.traceId, runtime.sample_rate_percent);
  if (opts.requestId && !trace.requestId) trace.requestId = opts.requestId;

  const spanId = newSpanId();
  const parentSpanId = parent?.spanId ?? opts.remoteParent?.spanId ?? null;
  const startedMs = Date.now();
  const t0 = performance.now();
  let status: SpanStatus = 'ok';
  const extraAttrs: Record<string, string | number | boolean> = {};
  const handle: SpanHandle = {
    setStatus: (st) => { status = st; if (st === 'error') trace.sawError = true; },
    setAttribute: (k, v) => { extraAttrs[k] = v; },
  };
  const active: ActiveSpan = { trace, spanId, name };
  try {
    return await als.run(active, () => fn(handle));
  } catch (e) {
    status = 'error';
    trace.sawError = true;
    throw e;
  } finally {
    const duration = Math.max(0, performance.now() - t0);
    const record: SpanRecord = {
      trace_id: trace.traceId,
      span_id: spanId,
      parent_span_id: parentSpanId,
      name: name.slice(0, 200),
      kind: opts.kind ?? 'internal',
      start_unix_ms: startedMs,
      duration_ms: Math.round(duration * 100) / 100,
      status,
      attributes: sanitizeAttributes({ ...opts.attributes, ...extraAttrs }),
      links: (opts.links ?? []).slice(0, 20),
      request_id: opts.requestId ?? trace.requestId,
      job_run_id: opts.jobRunId ?? null,
      connector_key: opts.connectorKey ?? null,
      dlq_item_id: opts.dlqItemId ?? null,
    };
    if (runtime.red.enabled && opts.red !== false) {
      red.record(opts.red ?? name, duration, status === 'error');
    }
    if (trace.rootDone) {
      // A span that outlived its root (fire-and-forget work): emit at once
      // under the keep decision the root already made.
      if (trace.keep || (status === 'error' && runtime.tail_sample_errors)) emit(trace, [record]);
    } else if (isRoot) {
      trace.rootDone = true;
      trace.keep = trace.sampled || (trace.sawError && runtime.tail_sample_errors);
      if (trace.keep) emit(trace, [...trace.spans, record]);
      trace.spans = [];
    } else {
      trace.spans.push(record);
    }
  }
}

/** Attribute values are safe labels only: bounded strings, numbers, booleans. No bodies, no secrets. */
export function sanitizeAttributes(
  attrs: Record<string, string | number | boolean> | undefined,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrs ?? {}).slice(0, 32)) {
    if (!/^[a-z][a-z0-9_.-]{0,63}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 200);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* RED metrics                                                         */
/* ------------------------------------------------------------------ */

export const RED_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;
const MAX_RED_SERIES = 500;
const MAX_RED_DURATIONS = 1000;

export interface RedSnapshot {
  name: string;
  rate_total: number;
  errors_total: number;
  error_ratio: number;
  duration_sum_ms: number;
  duration_avg_ms: number;
  duration_p95_ms: number | null;
  buckets: { le_ms: number | null; count: number }[];
}

interface RedSeries {
  total: number; errors: number; sumMs: number;
  buckets: number[]; durations: number[];
}

/** In-process RED registry (Rate, Errors, Duration) per operation name. Bounded series and samples. */
export class RedRegistry {
  private series = new Map<string, RedSeries>();

  record(name: string, durationMs: number, isError: boolean): void {
    const key = name.slice(0, 200);
    let s = this.series.get(key);
    if (!s) {
      if (this.series.size >= MAX_RED_SERIES) return;
      s = { total: 0, errors: 0, sumMs: 0, buckets: RED_BUCKETS_MS.map(() => 0).concat([0]), durations: [] };
      this.series.set(key, s);
    }
    s.total += 1;
    if (isError) s.errors += 1;
    s.sumMs += Math.max(0, durationMs);
    const idx = RED_BUCKETS_MS.findIndex((b) => durationMs <= b);
    s.buckets[idx === -1 ? RED_BUCKETS_MS.length : idx]! += 1;
    s.durations.push(durationMs);
    if (s.durations.length > MAX_RED_DURATIONS) s.durations.splice(0, s.durations.length - MAX_RED_DURATIONS);
  }

  snapshot(): RedSnapshot[] {
    return [...this.series.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, s]) => {
      const sorted = [...s.durations].sort((a, b) => a - b);
      const p95 = sorted.length
        ? sorted[Math.min(sorted.length, Math.max(1, Math.ceil(0.95 * sorted.length))) - 1]!
        : null;
      let cumulative = 0;
      const buckets = s.buckets.map((count, i) => {
        cumulative += count;
        return { le_ms: i < RED_BUCKETS_MS.length ? RED_BUCKETS_MS[i]! : null, count: cumulative };
      });
      return {
        name,
        rate_total: s.total,
        errors_total: s.errors,
        error_ratio: s.total ? s.errors / s.total : 0,
        duration_sum_ms: Math.round(s.sumMs * 100) / 100,
        duration_avg_ms: s.total ? Math.round((s.sumMs / s.total) * 100) / 100 : 0,
        duration_p95_ms: p95 === null ? null : Math.round(p95 * 100) / 100,
        buckets,
      };
    });
  }

  reset(): void { this.series.clear(); }
}

export const red = new RedRegistry();

/* ------------------------------------------------------------------ */
/* OTLP/HTTP JSON export payloads                                      */
/* ------------------------------------------------------------------ */

const SPAN_KIND_OTLP: Record<SpanKind, number> = { internal: 1, server: 2, client: 3, producer: 4, consumer: 5 };

function otlpAttributes(attrs: Record<string, string | number | boolean>): unknown[] {
  return Object.entries(attrs).map(([key, v]) => ({
    key,
    value: typeof v === 'string' ? { stringValue: v }
      : typeof v === 'boolean' ? { boolValue: v }
      : Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v },
  }));
}

/** OTLP ExportTraceServiceRequest (JSON) for a batch of spans. */
export function otlpTracePayload(spans: SpanRecord[], settings: OtelSettings): Record<string, unknown> {
  return {
    resourceSpans: [{
      resource: {
        attributes: otlpAttributes({
          'service.name': settings.service_name,
          'deployment.environment.name': settings.environment,
          'telemetry.sdk.name': 'sham-otel',
          'telemetry.sdk.language': 'nodejs',
        }),
      },
      scopeSpans: [{
        scope: { name: 'sham.observability', version: '1.0.0' },
        spans: spans.map((s) => ({
          traceId: s.trace_id,
          spanId: s.span_id,
          ...(s.parent_span_id ? { parentSpanId: s.parent_span_id } : {}),
          name: s.name,
          kind: SPAN_KIND_OTLP[s.kind],
          startTimeUnixNano: String(BigInt(s.start_unix_ms) * 1_000_000n),
          endTimeUnixNano: String(BigInt(s.start_unix_ms) * 1_000_000n + BigInt(Math.round(s.duration_ms * 1_000_000))),
          attributes: otlpAttributes(applyFieldMap({
            ...s.attributes,
            ...(s.request_id ? { 'sham.request_id': s.request_id } : {}),
            ...(s.job_run_id ? { 'sham.job_run_id': s.job_run_id } : {}),
            ...(s.connector_key ? { 'sham.connector_key': s.connector_key } : {}),
            ...(s.dlq_item_id ? { 'sham.dlq_item_id': s.dlq_item_id } : {}),
          }, settings.field_map ?? {})),
          links: s.links.map((l) => ({
            traceId: s.trace_id, spanId: s.span_id,
            attributes: otlpAttributes({ 'sham.link.kind': l.kind, 'sham.link.id': l.id }),
          })),
          status: { code: s.status === 'error' ? 2 : s.status === 'ok' ? 1 : 0 },
        })),
      }],
    }],
  };
}

/** OTLP ExportMetricsServiceRequest (JSON): RED counters + duration histogram per operation. */
export function otlpMetricsPayload(snapshot: RedSnapshot[], settings: OtelSettings, nowMs: number): Record<string, unknown> {
  const nano = String(BigInt(nowMs) * 1_000_000n);
  const sum = (name: string, unit: string, pick: (r: RedSnapshot) => number) => ({
    name, unit,
    sum: {
      aggregationTemporality: 2, isMonotonic: true,
      dataPoints: snapshot.map((r) => ({
        attributes: otlpAttributes({ 'sham.operation': r.name }),
        startTimeUnixNano: nano, timeUnixNano: nano, asInt: String(Math.round(pick(r))),
      })),
    },
  });
  return {
    resourceMetrics: [{
      resource: {
        attributes: otlpAttributes({
          'service.name': settings.service_name,
          'deployment.environment.name': settings.environment,
        }),
      },
      scopeMetrics: [{
        scope: { name: 'sham.observability', version: '1.0.0' },
        metrics: [
          sum('sham.operation.requests', '{request}', (r) => r.rate_total),
          sum('sham.operation.errors', '{error}', (r) => r.errors_total),
          {
            name: 'sham.operation.duration', unit: 'ms',
            histogram: {
              aggregationTemporality: 2,
              dataPoints: snapshot.map((r) => ({
                attributes: otlpAttributes({ 'sham.operation': r.name }),
                startTimeUnixNano: nano, timeUnixNano: nano,
                count: String(r.rate_total), sum: r.duration_sum_ms,
                bucketCounts: r.buckets.map((b, i) => String(b.count - (i ? r.buckets[i - 1]!.count : 0))),
                explicitBounds: RED_BUCKETS_MS,
              })),
            },
          },
        ],
      }],
    }],
  };
}

/** OTLP ExportLogsServiceRequest (JSON): one log record per span outcome.
 * Body and attributes are status words and safe labels only — zero secrets,
 * no request/response bodies, no error text. */
export function otlpLogsPayload(spans: SpanRecord[], settings: OtelSettings): Record<string, unknown> {
  return {
    resourceLogs: [{
      resource: {
        attributes: otlpAttributes({
          'service.name': settings.service_name,
          'deployment.environment.name': settings.environment,
        }),
      },
      scopeLogs: [{
        scope: { name: 'sham.observability', version: '1.0.0' },
        logRecords: spans.map((s) => ({
          timeUnixNano: String(BigInt(s.start_unix_ms) * 1_000_000n + BigInt(Math.round(s.duration_ms * 1_000_000))),
          observedTimeUnixNano: String(BigInt(s.start_unix_ms) * 1_000_000n),
          severityNumber: s.status === 'error' ? 17 : 9,
          severityText: s.status === 'error' ? 'ERROR' : 'INFO',
          body: { stringValue: `${s.name} ${s.status}` },
          attributes: otlpAttributes(applyFieldMap({
            ...s.attributes,
            'sham.span.kind': s.kind,
            'sham.duration_ms': Math.round(s.duration_ms * 100) / 100,
            ...(s.request_id ? { 'sham.request_id': s.request_id } : {}),
            ...(s.connector_key ? { 'sham.connector_key': s.connector_key } : {}),
          }, settings.field_map ?? {})),
          traceId: s.trace_id,
          spanId: s.span_id,
        })),
      }],
    }],
  };
}

/** Config fingerprint (package 40, point 4): binds a connection-test result
 * to the exact exporter shape it probed. The secret value never enters it. */
export function exporterFingerprint(settings: OtelSettings): string {
  const e = settings.exporter;
  return createHash('sha256').update(JSON.stringify({
    endpoint: e.endpoint, protocol: e.protocol, logs_enabled: e.logs_enabled,
    allow_private_endpoint: e.allow_private_endpoint,
    auth_header_name: e.auth_header_name, service_name: settings.service_name,
  })).digest('hex').slice(0, 32);
}

/* ------------------------------------------------------------------ */
/* SLOs + burn rate                                                    */
/* ------------------------------------------------------------------ */

export type SloKey = 'availability' | 'latency_p95' | 'job_success' | 'connector_freshness';
export type SloState = 'ok' | 'warning' | 'breached' | 'insufficient_data';
export type SloEvent = 'slo.burn_warning' | 'slo.breached' | 'slo.recovered';

export interface SloObservation {
  key: SloKey;
  target_percent: number;
  /** Fast window (page) and slow window (ticket) good/total counts. */
  fast: { good: number; total: number };
  slow: { good: number; total: number };
  /** The measured value over the slow window (percent, or ms for latency_p95). */
  value: number | null;
}

export interface SloEvaluation {
  key: SloKey;
  state: SloState;
  target_percent: number;
  value: number | null;
  error_ratio_fast: number | null;
  error_ratio_slow: number | null;
  burn_rate_fast: number | null;
  burn_rate_slow: number | null;
  samples_fast: number;
  samples_slow: number;
}

/**
 * Burn rate = observed error ratio / budgeted error ratio. Multi-window:
 * breached when the fast window burns at/above the breach threshold while
 * the slow window is also burning at/above the warning threshold (a real,
 * sustained breach, not one spike); warning when either window burns
 * at/above the warning threshold; insufficient_data below min_samples so a
 * quiet system never pages on two requests.
 */
export function evaluateSlo(obs: SloObservation, slo: OtelSettings['slo']): SloEvaluation {
  const budget = Math.max(1e-9, 1 - obs.target_percent / 100);
  const ratio = (w: { good: number; total: number }): number | null =>
    w.total > 0 ? Math.min(1, Math.max(0, (w.total - w.good) / w.total)) : null;
  const errFast = ratio(obs.fast);
  const errSlow = ratio(obs.slow);
  const burnFast = errFast === null ? null : errFast / budget;
  const burnSlow = errSlow === null ? null : errSlow / budget;
  let state: SloState;
  if (obs.slow.total < slo.min_samples || burnFast === null || burnSlow === null) {
    state = 'insufficient_data';
  } else if (burnFast >= slo.burn_breach_threshold && burnSlow >= slo.burn_warning_threshold) {
    state = 'breached';
  } else if (burnFast >= slo.burn_warning_threshold || burnSlow >= slo.burn_warning_threshold) {
    state = 'warning';
  } else {
    state = 'ok';
  }
  const round = (n: number | null): number | null => (n === null ? null : Math.round(n * 10000) / 10000);
  return {
    key: obs.key, state, target_percent: obs.target_percent, value: obs.value,
    error_ratio_fast: round(errFast), error_ratio_slow: round(errSlow),
    burn_rate_fast: round(burnFast), burn_rate_slow: round(burnSlow),
    samples_fast: obs.fast.total, samples_slow: obs.slow.total,
  };
}

/**
 * The event a state transition emits, or null. Only transitions emit:
 * entering warning, entering breached, and returning to ok from either.
 * insufficient_data never emits and never counts as recovery, so a data gap
 * cannot fake a `slo.recovered`.
 */
export function sloTransitionEvent(prev: SloState, next: SloState): SloEvent | null {
  if (prev === next) return null;
  if (next === 'breached') return 'slo.breached';
  if (next === 'warning' && prev !== 'breached') return 'slo.burn_warning';
  if (next === 'ok' && (prev === 'warning' || prev === 'breached')) return 'slo.recovered';
  return null;
}

/**
 * Echo guard: an SLO event must never re-enter the evaluator as a signal.
 * Events whose source is the evaluator itself (or whose name is one of the
 * slo.* events) are refused as observations/triggers, so an automation flow
 * reacting to `slo.breached` cannot loop back into another evaluation emit.
 */
export function isSloEcho(source: string, event: string): boolean {
  return source === 'slo' || source === 'slo_evaluator' || event.startsWith('slo.');
}

/**
 * Canonical dedupe key for one SLO event occurrence: SLO + event + the
 * evaluation-interval bucket. A repeat evaluation inside the same bucket, or
 * a second process racing the same transition, inserts nothing in the
 * existing automation_event_outbox (its dedupe_key is unique).
 */
export function sloDedupeKey(key: SloKey, event: SloEvent, atMs: number, intervalMinutes: number): string {
  const bucket = Math.floor(atMs / (Math.max(1, intervalMinutes) * 60_000));
  return `slo:${key}:${event}:${bucket}`;
}
