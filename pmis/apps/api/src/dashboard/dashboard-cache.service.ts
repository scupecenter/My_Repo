import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, finalize } from 'rxjs';

type Json = Record<string, unknown>;
interface Entry { at: number; value: Json }

/** One Decimal figure as a number, or null when the value is not a Decimal. Prisma can hand a jsonb figure over as a
 * Decimal instance (toNumber on the prototype) or already stripped to its plain {d, e, s} shape (d = base-1e7 digit
 * chunks, e = the exponent of the most significant digit, s = the sign); both are the same figure and must reach the
 * caller as a number, never as an object (PMO item 8). */
export function decimalFigureOrNull(value: unknown): number | null {
  if (value === null || typeof value !== 'object') return null;
  const toNumber = (value as { toNumber?: unknown }).toNumber;
  if (typeof toNumber === 'function') {
    const n = (toNumber as () => unknown).call(value);
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  }
  const shape = value as { d?: unknown; e?: unknown; s?: unknown };
  const chunks = Array.isArray(shape.d) ? shape.d.map((chunk) => Number(chunk)) : [];
  const exponent = Number(shape.e);
  const sign = Number(shape.s);
  if (chunks.length === 0 || !chunks.every((chunk) => Number.isInteger(chunk) && chunk >= 0)
    || !Number.isInteger(exponent) || (sign !== 1 && sign !== -1 && sign !== 0)) return null;
  const digits = chunks.map((chunk, i) => (i === 0 ? String(chunk) : String(chunk).padStart(7, '0'))).join('');
  const n = Number(`${sign < 0 ? '-' : ''}${digits}e${exponent - (digits.length - 1)}`);
  return Number.isFinite(n) ? n : null;
}

/** Deep copy of a cached JSON answer. A JSON round trip, never structuredClone: structuredClone strips the Decimal
 * prototype off the rollup figures, so progress_pct reached the caller as a plain {d, e, s} object instead of a
 * number (PMO item 8). The replacer turns every Decimal figure (instance or stripped shape) into its number, so the
 * cached copy and every caller copy carry plain JSON figures only. */
function cloneJson(value: Json): Json {
  // The replacer reads the original value through `this[key]`: JSON.stringify applies a Decimal's toJSON (a string)
  // before the replacer sees it, and the figure must land in the cache as a number, not a string.
  return JSON.parse(JSON.stringify(value, function (this: Record<string, unknown>, key: string, v: unknown) {
    return decimalFigureOrNull(key === '' ? v : this[key]) ?? v;
  })) as Json;
}

/**
 * A short, in-process cache of the heavy part of GET /dashboard (the dash_overview call). It is not a shared store: each API process keeps its own.
 *
 * What makes an entry safe to share: the key is built by the caller from everything the result depends on (the caller's dashboard and issues
 * region scope read live on every request, the filters, the view, the override flag, the resolved site set of the filter tree). So a rights, role or
 * delegation change takes effect on the next request and an entry can never serve another scope. The rights check itself runs on every request,
 * before the cache is asked.
 *
 * Staleness (stated in the docs): an execution write (a task or site write, PMO item 8) and a change to settings, goals, weights,
 * calendars, SLA rules, delay periods, imports, portfolios or a data reset clear the cache at once (DashboardCacheInvalidator), so the
 * dashboard and the portfolio rollup return the live execution figure on the next read; other register data shows within the TTL
 * (30 s by default, settings_registry dashboard.cache_ttl_ms applied by OpsLimitsService refresh; 0 turns it off).
 */
let ttlMs = 30_000;
let ttlLocked = false;

/**
 * Bootstrap installs an explicit TTL override when the configuration carries
 * one (tests: 0 keeps suites that write straight to the database reading
 * live figures, exactly as the old DASHBOARD_CACHE_TTL_MS=0 test env did).
 * loadConfig never sets it, so production stays governed by the stored
 * dashboard.cache_ttl_ms refresh below; while locked, refresh cannot
 * re-enable the cache under a test suite.
 */
export function configureDashboardCacheTtl(value: number | undefined): void {
  if (value === undefined) { ttlLocked = false; ttlMs = 30_000; return; }
  ttlMs = value;
  ttlLocked = true;
}

/** Applies the stored dashboard.cache_ttl_ms value (OpsLimitsService refresh is the caller); invalid values keep the last TTL. */
export function applyDashboardCacheTtl(value: unknown): void {
  if (ttlLocked) return;
  const raw = (value as { ttl_ms?: unknown } | null)?.ttl_ms;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 3_600_000) ttlMs = raw;
}

@Injectable()
export class DashboardCacheService {
  private get ttl(): number { return ttlMs; }
  private readonly max = 200;
  private readonly entries = new Map<string, Entry>();
  private readonly flying = new Map<string, Promise<Entry>>();
  private generation = 0;

  /** The cached value for `key`, or the one run of `load` that every concurrent caller of the same key shares. `computedAt` is when the figures were read. */
  async getOrLoad(key: string, load: () => Promise<Json>): Promise<{ value: Json; computedAt: Date }> {
    if (this.ttl === 0) return { value: await load(), computedAt: new Date() };
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit && now - hit.at < this.ttl) return { value: cloneJson(hit.value), computedAt: new Date(hit.at) };
    if (hit) this.entries.delete(key);
    let run = this.flying.get(key);
    if (!run) {
      const gen = this.generation;
      run = (async (): Promise<Entry> => {
        const entry: Entry = { at: Date.now(), value: await load() };
        // A clear() that happened while this load ran means the figures may predate the change: serve them to the waiting callers, never keep them.
        if (gen === this.generation) {
          this.entries.set(key, entry);
          while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value as string);
        }
        return entry;
      })().finally(() => {
        this.flying.delete(key);
      });
      this.flying.set(key, run);
    }
    const e = await run;
    return { value: cloneJson(e.value), computedAt: new Date(e.at) };
  }

  /** Drops every entry, and keeps the loads that are running from storing their result. */
  clear(): void {
    this.generation++;
    this.entries.clear();
    this.flying.clear();
  }

  size(): number {
    return this.entries.size;
  }
}

/** The requests whose success changes what the dashboard and the portfolio rollup compute — configuration writes and execution writes
 * (task transitions and site writes, PMO item 8): they clear the cache once they have committed. */
export const CLEARING = /^\/api\/v1\/(settings|dashboard|goals|weights|workflow|matrix|roles|delegations|regions|master-import|import-batches|data-hub|templates|custom-fields|list-catalogues|project-portfolios|tasks|sites)(\/|\?|$)/;

/** Registered before TxInterceptor, so it runs after the request's transaction has committed. */
@Injectable()
export class DashboardCacheInvalidator implements NestInterceptor {
  constructor(private readonly cache: DashboardCacheService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{ method: string; originalUrl?: string; url: string }>();
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next.handle();
    const url = req.originalUrl ?? req.url;
    if (!CLEARING.test(url)) return next.handle();
    return next.handle().pipe(finalize(() => this.cache.clear()));
  }
}
