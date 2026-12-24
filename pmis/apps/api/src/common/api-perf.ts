import { AsyncLocalStorage } from 'node:async_hooks';
import { otelEnabled, withSpan } from '../observability/otel';
import { createHash } from 'node:crypto';

/**
 * Server-side API performance measurement (migration 11987).
 *
 * What is measured, per HTTP request: total time, the time spent inside
 * database calls made through DbService.tx (so application time is the
 * remainder), the number of those calls, and repeated identical query shapes
 * inside one request (the N+1 signal). One database call here is one
 * API-to-database round trip: a Prisma model operation or one raw query
 * (a raw query that calls a database function is one round trip, however
 * much work the function does inside the database).
 *
 * Safe labels only: the HTTP method, the route template (never a concrete
 * id, query string or body), the status class, timings, counts, and a query
 * fingerprint that is either `model.method` or `raw:<sha256 of the SQL
 * template text>`. Argument values are never read, hashed or stored.
 */

type PerfBudgetMode = 'warn' | 'enforce';
type PerfAlertChannel = 'in_app' | 'email' | 'sms' | 'whatsapp';
export type PerfViolationKind = 'nplus1' | 'budget_count' | 'budget_db' | 'budget_total';

export interface ApiPerfSettings {
  enabled: boolean;
  sample_rate_percent: number;
  retention_days: number;
  flush_interval_seconds: number;
  max_buffer_samples: number;
  config_refresh_seconds: number;
  budget_mode: PerfBudgetMode;
  budget_max_queries: number;
  budget_max_db_ms: number;
  budget_max_total_ms: number;
  nplus1_enabled: boolean;
  nplus1_threshold: number;
  alerts_enabled: boolean;
  alert_window_minutes: number;
  alert_min_occurrences: number;
  alert_channels: PerfAlertChannel[];
  regression_enabled: boolean;
  regression_recent_minutes: number;
  regression_baseline_hours: number;
  regression_min_samples: number;
  regression_ratio_percent: number;
  regression_min_delta_ms: number;
  regression_cooldown_minutes: number;
  excluded_routes: string[];
}

/** Fallback defaults only: the settings door (11987) governs and is re-read on the refresh cadence. */
export const API_PERF_DEFAULTS: ApiPerfSettings = {
  enabled: true,
  sample_rate_percent: 10,
  retention_days: 30,
  flush_interval_seconds: 15,
  max_buffer_samples: 5000,
  config_refresh_seconds: 30,
  budget_mode: 'warn',
  budget_max_queries: 50,
  budget_max_db_ms: 1000,
  budget_max_total_ms: 3000,
  nplus1_enabled: true,
  nplus1_threshold: 8,
  alerts_enabled: true,
  alert_window_minutes: 15,
  alert_min_occurrences: 3,
  alert_channels: ['in_app'],
  regression_enabled: true,
  regression_recent_minutes: 60,
  regression_baseline_hours: 24,
  regression_min_samples: 30,
  regression_ratio_percent: 150,
  regression_min_delta_ms: 100,
  regression_cooldown_minutes: 240,
  excluded_routes: ['/health', '/settings/api-perf'],
};

const CHANNELS: PerfAlertChannel[] = ['in_app', 'email', 'sms', 'whatsapp'];

const clampInt = (v: unknown, fallback: number, lo: number, hi: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback;
  return Math.min(hi, Math.max(lo, n));
};

/** Merges a settings-door answer over the defaults, clamping every number to the door's own range. */
export function mergeApiPerfSettings(raw: unknown): ApiPerfSettings {
  const b = (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const d = API_PERF_DEFAULTS;
  const bool = (k: keyof ApiPerfSettings): boolean => (typeof b[k] === 'boolean' ? (b[k] as boolean) : (d[k] as boolean));
  const channels = Array.isArray(b.alert_channels)
    ? CHANNELS.filter((c) => (b.alert_channels as unknown[]).includes(c))
    : [...d.alert_channels];
  const excluded = Array.isArray(b.excluded_routes)
    ? (b.excluded_routes as unknown[]).filter((r): r is string => typeof r === 'string' && /^\/[A-Za-z0-9_/:.-]{0,199}$/.test(r)).slice(0, 50)
    : [...d.excluded_routes];
  return {
    enabled: bool('enabled'),
    sample_rate_percent: clampInt(b.sample_rate_percent, d.sample_rate_percent, 0, 100),
    retention_days: clampInt(b.retention_days, d.retention_days, 1, 365),
    flush_interval_seconds: clampInt(b.flush_interval_seconds, d.flush_interval_seconds, 1, 3600),
    max_buffer_samples: clampInt(b.max_buffer_samples, d.max_buffer_samples, 10, 100000),
    config_refresh_seconds: clampInt(b.config_refresh_seconds, d.config_refresh_seconds, 5, 3600),
    budget_mode: b.budget_mode === 'enforce' ? 'enforce' : 'warn',
    budget_max_queries: clampInt(b.budget_max_queries, d.budget_max_queries, 1, 10000),
    budget_max_db_ms: clampInt(b.budget_max_db_ms, d.budget_max_db_ms, 1, 600000),
    budget_max_total_ms: clampInt(b.budget_max_total_ms, d.budget_max_total_ms, 1, 600000),
    nplus1_enabled: bool('nplus1_enabled'),
    nplus1_threshold: clampInt(b.nplus1_threshold, d.nplus1_threshold, 2, 1000),
    alerts_enabled: bool('alerts_enabled'),
    alert_window_minutes: clampInt(b.alert_window_minutes, d.alert_window_minutes, 1, 1440),
    alert_min_occurrences: clampInt(b.alert_min_occurrences, d.alert_min_occurrences, 1, 10000),
    alert_channels: channels,
    regression_enabled: bool('regression_enabled'),
    regression_recent_minutes: clampInt(b.regression_recent_minutes, d.regression_recent_minutes, 5, 10080),
    regression_baseline_hours: clampInt(b.regression_baseline_hours, d.regression_baseline_hours, 1, 2160),
    regression_min_samples: clampInt(b.regression_min_samples, d.regression_min_samples, 1, 100000),
    regression_ratio_percent: clampInt(b.regression_ratio_percent, d.regression_ratio_percent, 101, 10000),
    regression_min_delta_ms: clampInt(b.regression_min_delta_ms, d.regression_min_delta_ms, 0, 600000),
    regression_cooldown_minutes: clampInt(b.regression_cooldown_minutes, d.regression_cooldown_minutes, 1, 10080),
    excluded_routes: excluded,
  };
}

const ID_SEGMENT = /^(\d+|[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}|[0-9a-fA-F]{16,}|[A-Za-z0-9_-]{32,})$/;

/**
 * The route label stored for a request: the framework route template when it
 * is known, otherwise the path with every id-like segment replaced by `:id`.
 * The query string and fragment never survive, and the API prefix is dropped
 * so labels match the contract paths.
 */
export function routeTemplate(template: string | undefined | null, rawPath: string): string {
  const fromTemplate = typeof template === 'string' && template.startsWith('/') ? template.split(/[?#]/)[0] ?? '' : '';
  const base = fromTemplate || (rawPath.split(/[?#]/)[0] ?? '/');
  const noPrefix = base.replace(/^\/api\/v1(?=\/|$)/, '') || '/';
  const segments = noPrefix.split('/').map((s) => {
    if (s === '') return '';
    if (s.startsWith(':') || s.startsWith('{')) return ':id';
    if (ID_SEGMENT.test(s)) return ':id';
    return /^[A-Za-z0-9_.-]{1,80}$/.test(s) ? s : ':id';
  });
  return segments.join('/').slice(0, 200) || '/';
}

export function isExcludedRoute(route: string, excluded: string[]): boolean {
  return excluded.some((p) => route === p || route.startsWith(`${p}/`));
}

/** A raw-query fingerprint: the hash of the SQL template text only, never of any value bound into it. */
export function rawQueryFingerprint(args: unknown[]): string {
  let text = '';
  const first = args[0];
  if (Array.isArray(first)) text = first.join('?');
  else if (typeof first === 'string') text = first;
  else if (typeof first === 'object' && first !== null) {
    const o = first as Record<string, unknown>;
    if (Array.isArray(o.strings)) text = (o.strings as unknown[]).join('?');
    else if (typeof o.text === 'string') text = o.text;
    else if (typeof o.sql === 'string') text = o.sql;
  }
  const normalised = text.replace(/\s+/g, ' ').trim().slice(0, 4000);
  return `raw:${createHash('sha256').update(normalised, 'utf8').digest('hex').slice(0, 16)}`;
}

export interface PerfViolation {
  kind: PerfViolationKind;
  method: string;
  route: string;
  fingerprint: string | null;
  occurrences: number;
  query_count: number;
  db_ms: number;
  total_ms: number;
  threshold: number;
}

export interface PerfSample {
  method: string;
  route: string;
  status_class: number;
  total_ms: number;
  db_ms: number;
  app_ms: number;
  query_count: number;
  max_query_ms: number;
  nplus1_fingerprint: string | null;
  nplus1_count: number;
  budget_breached: boolean;
  sampled: boolean;
}

/** Thrown inside the request transaction when the budget mode is `enforce` and a query crosses the count/time budget. */
export class PerfBudgetError extends Error {
  readonly violation: PerfViolation;
  constructor(violation: PerfViolation) {
    super(`api perf budget exceeded: ${violation.kind} on ${violation.method} ${violation.route}`);
    this.name = 'PerfBudgetError';
    this.violation = violation;
  }
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The per-request measurement state. One instance per measured request, held in async-local storage. */
export class RequestPerf {
  readonly method: string;
  readonly route: string;
  readonly sampled: boolean;
  private readonly cfg: ApiPerfSettings;
  private readonly startedAt: number;
  private queryCount = 0;
  private dbMs = 0;
  private maxQueryMs = 0;
  private readonly shapes = new Map<string, number>();
  private readonly flagged = new Set<string>();
  readonly violations: PerfViolation[] = [];

  constructor(method: string, route: string, cfg: ApiPerfSettings, sampled: boolean, now: () => number = () => performance.now()) {
    this.method = method;
    this.route = route;
    this.cfg = cfg;
    this.sampled = sampled;
    this.startedAt = now();
    this.now = now;
  }

  private readonly now: () => number;

  get queries(): number { return this.queryCount; }
  get dbTimeMs(): number { return round2(this.dbMs); }

  private violation(kind: PerfViolationKind, fingerprint: string | null, occurrences: number, threshold: number): PerfViolation {
    return {
      kind, method: this.method, route: this.route, fingerprint, occurrences,
      query_count: this.queryCount, db_ms: round2(this.dbMs),
      total_ms: round2(this.now() - this.startedAt), threshold,
    };
  }

  /**
   * Records one finished database call. Returns the budget violation to throw
   * in enforce mode (count or database time, checked at the query boundary so
   * the request transaction rolls back), or null. N+1 and warn-mode breaches
   * are recorded for the aggregated alert and never throw.
   */
  recordQuery(fingerprint: string, ms: number): PerfBudgetError | null {
    this.queryCount += 1;
    this.dbMs += Math.max(0, ms);
    this.maxQueryMs = Math.max(this.maxQueryMs, ms);
    const seen = (this.shapes.get(fingerprint) ?? 0) + 1;
    this.shapes.set(fingerprint, seen);
    if (this.cfg.nplus1_enabled && seen >= this.cfg.nplus1_threshold && !this.flagged.has(fingerprint)) {
      this.flagged.add(fingerprint);
      this.violations.push(this.violation('nplus1', fingerprint, seen, this.cfg.nplus1_threshold));
    }
    if (this.queryCount > this.cfg.budget_max_queries && !this.flagged.has('budget_count')) {
      this.flagged.add('budget_count');
      const v = this.violation('budget_count', null, this.queryCount, this.cfg.budget_max_queries);
      this.violations.push(v);
      if (this.cfg.budget_mode === 'enforce') return new PerfBudgetError(v);
    }
    if (this.dbMs > this.cfg.budget_max_db_ms && !this.flagged.has('budget_db')) {
      this.flagged.add('budget_db');
      const v = this.violation('budget_db', null, this.queryCount, this.cfg.budget_max_db_ms);
      this.violations.push(v);
      if (this.cfg.budget_mode === 'enforce') return new PerfBudgetError(v);
    }
    return null;
  }

  /** Closes the request: the total-time budget is alert-only (the transaction has committed by then). */
  finish(status: number): PerfSample {
    const total = Math.max(0, this.now() - this.startedAt);
    if (total > this.cfg.budget_max_total_ms && !this.flagged.has('budget_total')) {
      this.flagged.add('budget_total');
      this.violations.push(this.violation('budget_total', null, this.queryCount, this.cfg.budget_max_total_ms));
    }
    let worstFingerprint: string | null = null;
    let worstCount = 0;
    for (const [fp, n] of this.shapes) if (n > worstCount) { worstCount = n; worstFingerprint = fp; }
    const nplus1 = this.cfg.nplus1_enabled && worstCount >= this.cfg.nplus1_threshold;
    return {
      method: this.method,
      route: this.route,
      status_class: Math.min(5, Math.max(1, Math.floor(status / 100) || 5)),
      total_ms: round2(total),
      db_ms: round2(this.dbMs),
      app_ms: round2(Math.max(0, total - this.dbMs)),
      query_count: this.queryCount,
      max_query_ms: round2(this.maxQueryMs),
      nplus1_fingerprint: nplus1 ? worstFingerprint : null,
      nplus1_count: nplus1 ? worstCount : 0,
      budget_breached: this.violations.some((v) => v.kind !== 'nplus1'),
      sampled: this.sampled,
    };
  }
}

const als = new AsyncLocalStorage<RequestPerf>();

export function runWithPerf<T>(perf: RequestPerf, fn: () => T): T {
  return als.run(perf, fn);
}

function currentPerf(): RequestPerf | undefined {
  return als.getStore();
}

/** Exact percentile (nearest-rank) of a duration list; the SQL summary uses percentile_cont over stored samples. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1] ?? null;
}

export interface AggregatedViolation extends PerfViolation {
  requests: number;
}

/** Groups violations from many requests into one aggregated alert row per kind, route and fingerprint. */
export function aggregateViolations(violations: PerfViolation[]): AggregatedViolation[] {
  const byKey = new Map<string, AggregatedViolation>();
  for (const v of violations) {
    const key = `${v.kind}|${v.method}|${v.route}|${v.fingerprint ?? ''}`;
    const cur = byKey.get(key);
    if (!cur) {
      byKey.set(key, { ...v, requests: 1 });
    } else {
      cur.requests += 1;
      cur.occurrences = Math.max(cur.occurrences, v.occurrences);
      cur.query_count = Math.max(cur.query_count, v.query_count);
      cur.db_ms = Math.max(cur.db_ms, v.db_ms);
      cur.total_ms = Math.max(cur.total_ms, v.total_ms);
    }
  }
  return [...byKey.values()];
}

const MODEL_METHODS = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany',
  'create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn',
  'upsert', 'delete', 'deleteMany', 'count', 'aggregate', 'groupBy',
]);
const RAW_METHODS = new Set(['$queryRaw', '$executeRaw', '$runCommandRaw']);

type Thenable = { then: (onOk?: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => Promise<unknown> };

const isThenable = (v: unknown): v is Thenable =>
  typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';

/**
 * Wraps a Prisma promise without starting it: timing and counting begin only
 * when the caller actually awaits, so lazy queries, Promise.all batches and
 * the array form of $transaction keep their original behaviour.
 */
function wrapThenable(invoke: () => unknown, fingerprint: string): unknown {
  let started: Promise<unknown> | null = null;
  const start = (): Promise<unknown> => {
    if (!started) {
      const perf = currentPerf();
      const t0 = performance.now();
      let result: unknown;
      try { result = invoke(); } catch (err) { result = Promise.reject(err); }
      if (!isThenable(result)) result = Promise.resolve(result);
      const measured = Promise.resolve(result).then(
        (value) => {
          const breach = perf?.recordQuery(fingerprint, performance.now() - t0);
          if (breach) throw breach;
          return value;
        },
        (err: unknown) => {
          perf?.recordQuery(fingerprint, performance.now() - t0);
          throw err;
        },
      );
      // Item 79: one child span per database call under the request/job
      // trace, named by the same safe fingerprint perf uses. Pass-through
      // when the observability flag is off.
      started = otelEnabled()
        ? withSpan(`db ${fingerprint}`, {
            kind: 'client', red: `db ${fingerprint}`,
            attributes: { 'db.system.name': 'postgresql', 'db.operation.name': fingerprint },
          }, () => measured)
        : measured;
    }
    return started;
  };
  return {
    then: (onOk?: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => start().then(onOk, onErr),
    catch: (onErr?: (e: unknown) => unknown) => start().catch(onErr),
    finally: (onDone?: () => void) => start().finally(onDone),
  };
}

const proxyCache = new WeakMap<object, object>();

/**
 * Instruments a transaction client for the ambient request measurement.
 * Model delegates and raw queries are counted; everything else (including
 * $transaction itself) passes through untouched. Outside a measured request
 * the client is returned as-is.
 */
export function instrumentTx<T extends object>(tx: T): T {
  if (!currentPerf() && !otelEnabled()) return tx;
  const cached = proxyCache.get(tx);
  if (cached) return cached as T;
  const proxy = new Proxy(tx, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof prop !== 'string') return value;
      if (RAW_METHODS.has(prop) && typeof value === 'function') {
        return (...args: unknown[]) => wrapThenable(
          () => (value as (...a: unknown[]) => unknown).apply(target, args),
          rawQueryFingerprint(args),
        );
      }
      if (typeof value === 'object' && value !== null && !prop.startsWith('$')) {
        const delegate: object = value;
        return new Proxy(delegate, {
          get(dTarget, dProp) {
            const dValue: unknown = Reflect.get(dTarget, dProp, dTarget);
            if (typeof dProp === 'string' && MODEL_METHODS.has(dProp) && typeof dValue === 'function') {
              return (...args: unknown[]) => wrapThenable(
                () => (dValue as (...a: unknown[]) => unknown).apply(dTarget, args),
                `${prop}.${dProp}`,
              );
            }
            return dValue;
          },
        });
      }
      return value;
    },
  });
  proxyCache.set(tx, proxy);
  return proxy;
}
