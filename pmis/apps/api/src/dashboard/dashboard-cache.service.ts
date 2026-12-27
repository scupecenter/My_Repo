import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, finalize } from 'rxjs';
import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';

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
 * A short, in-process cache of the heavy part of GET /dashboard (the dash_overview call) and of the portfolio
 * rollups. It is not a shared store: each API process keeps its own.
 *
 * OFF by default (Master item 249): the dashboard reads live unless an admin turns the cache on from the screen
 * (Settings > Screens > Dashboard, the typed registry key `dashboard.cache_ttl_seconds`, int seconds, default 0,
 * range 0 to 300, reason + If-Match, audited through the one settings write door). There is no environment
 * switch: the TTL is read live from the settings store on every request (dashboardCacheTtlMs), so saving 0
 * returns to live reads at once and no restart or server file is involved.
 *
 * What makes an entry safe to share: the key is built by the caller from everything the result depends on (the caller's dashboard and issues
 * region scope read live on every request, the filters, the view, the override flag, the resolved site set of the filter tree). So a rights, role or
 * delegation change takes effect on the next request and an entry can never serve another scope. The rights check itself runs on every request,
 * before the cache is asked.
 *
 * Staleness while an admin has it on (stated on the settings screen): an execution write (a task or site write, PMO item 8) and a change to settings, goals, weights,
 * calendars, SLA rules, delay periods, imports, portfolios or a data reset clear the cache at once (DashboardCacheInvalidator), so the
 * dashboard and the portfolio rollup return the live execution figure on the next read; other register data shows within the TTL the admin chose.
 * `meta.as_of` always names when the figures were read. While off, every read is live and `as_of` is the read time.
 */
@Injectable()
export class DashboardCacheService {
  private readonly max = 200;
  private readonly entries = new Map<string, Entry>();
  private readonly flying = new Map<string, Promise<Entry>>();
  private generation = 0;

  /**
   * The cached value for `key`, or the one run of `load` that every concurrent caller of the same key shares.
   * `ttlMs` is the admin's setting read live by the caller for this request (dashboardCacheTtlMs): 0 (the
   * default) means no cache at all, a live load on every call. `computedAt` is when the figures were read.
   */
  async getOrLoad(key: string, ttlMs: number, load: () => Promise<Json>): Promise<{ value: Json; computedAt: Date }> {
    const ttl = Number.isFinite(ttlMs) ? Math.min(300_000, Math.max(0, Math.floor(ttlMs))) : 0;
    if (ttl === 0) return { value: await load(), computedAt: new Date() };
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit && now - hit.at < ttl) return { value: cloneJson(hit.value), computedAt: new Date(hit.at) };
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

/** The typed registry key of the dashboard cache TTL (migration 12731): int seconds, 0 = off (live reads, the default), at most 300. */
export const DASHBOARD_CACHE_TTL_KEY = 'dashboard.cache_ttl_seconds';

/**
 * The TTL in force for this request, read live from the settings store through calc_setting (the same reader
 * the dashboard's other settings use; the registry default 0 applies until an admin saves a value). Any value
 * outside the declared 0..300 seconds reads as off, so a corrupt row can never turn the cache on by itself.
 */
export async function dashboardCacheTtlMs(db: DbService): Promise<number> {
  const rows = await db.tx.$queryRaw<{ v: number }[]>(Prisma.sql`
    SELECT coalesce((calc_setting(${DASHBOARD_CACHE_TTL_KEY}::text, '0'::jsonb) #>> '{}')::int, 0) AS v`);
  const seconds = rows[0]?.v ?? 0;
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 300 ? seconds * 1000 : 0;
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
