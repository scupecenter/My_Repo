import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';

/**
 * ENG-25: the one shared job engine. Every timer of the API registers here (code, cadence, handler) instead of owning a `setInterval` or a `setTimeout`.
 *
 * The Settings switch `jobs.engine` (migration 3060, default OFF) decides how a tick runs:
 *  - OFF: the handler runs exactly as it did before, with no lock, no registry check and no run row.
 *  - ON: the tick first asks the registry (`job_enabled(code)`, Settings > job registry), takes a cluster-wide advisory lock (a second API instance skips the
 *    tick), writes a `job_runs` row named `engine.<code>` and runs the handler. A failure is recorded and never thrown.
 * Cadence, start-up delay and order are the caller's, unchanged. The engine only owns the timer, so a switch change applies at the next tick, no restart.
 */
export interface JobOpts {
  /** the job refreshes the memory of every API instance, so it takes no cluster lock */
  perInstance?: boolean;
  /** the handler already writes its own `job_runs` row, so the engine adds none */
  ownRun?: boolean;
}
export interface EverySpec extends JobOpts { code: string; everyMs: number; /** run once this long after start-up (the start-up call of the old code) */ startDelayMs?: number }
export interface ChainSpec extends JobOpts { code: string; /** the instant of the next run; read again after every run */ next: () => Promise<Date> | Date; /** run once at start-up, before the first chain tick */ atStart?: boolean }
export interface AfterSpec extends JobOpts { code: string; delayMs: number }
export type JobHandler = () => Promise<unknown> | unknown;

/** The names of the codes this engine has been given, for the tests and the Settings screen. */
export const ENGINE_RUN_PREFIX = 'engine.';

@Injectable()
export class JobEngineService implements OnModuleDestroy {
  private readonly log = new Logger('JobEngine');
  private readonly intervals = new Set<NodeJS.Timeout>();
  private readonly timeouts = new Set<NodeJS.Timeout>();
  private readonly chains = new Map<string, NodeJS.Timeout>();
  private readonly rearmers = new Map<string, () => void>();
  private readonly codes = new Set<string>();
  private stopped = false;

  constructor(private readonly db: DbService) {}

  /** The codes registered since start-up (read only). */
  registered(): string[] { return [...this.codes].sort(); }

  onModuleDestroy(): void {
    this.stopped = true;
    for (const t of this.intervals) clearInterval(t);
    for (const t of this.timeouts) clearTimeout(t);
    for (const t of this.chains.values()) clearTimeout(t);
    this.intervals.clear();
    this.timeouts.clear();
    this.chains.clear();
  }

  /** A fixed-interval timer, optionally with the old start-up call. */
  every(spec: EverySpec, fn: JobHandler): void {
    this.codes.add(spec.code);
    const t = setInterval(() => void this.dispatch(spec.code, fn, spec), spec.everyMs);
    t.unref();
    this.intervals.add(t);
    if (spec.startDelayMs !== undefined) this.after({ code: spec.code, delayMs: spec.startDelayMs, perInstance: spec.perInstance, ownRun: spec.ownRun }, fn);
  }

  /** A one-off timer (a start-up call). */
  after(spec: AfterSpec, fn: JobHandler): void {
    this.codes.add(spec.code);
    const t: NodeJS.Timeout = setTimeout(() => {
      this.timeouts.delete(t);
      void this.dispatch(spec.code, fn, spec);
    }, spec.delayMs);
    t.unref();
    this.timeouts.add(t);
  }

  /** A chain of runs, each at the instant `next()` gives (the daily jobs). The caller keeps its own start-up call. */
  chain(spec: ChainSpec, fn: JobHandler): Promise<void> {
    this.codes.add(spec.code);
    const arm = async (): Promise<void> => {
      if (this.stopped) return;
      const old = this.chains.get(spec.code);
      if (old) clearTimeout(old);
      let at: Date;
      try { at = await spec.next(); } catch { at = new Date(Date.now() + 3_600_000); }
      if (this.stopped) return;
      const t = setTimeout(() => { void Promise.resolve(this.dispatch(spec.code, fn, spec)).finally(() => void arm()); }, Math.max(1_000, at.getTime() - Date.now()));
      t.unref();
      this.chains.set(spec.code, t);
    };
    this.rearmers.set(spec.code, () => void arm());
    return arm();                                           // resolves once the first run is armed
  }

  /** Sets a chain again at once (an admin changed the hour of a nightly job, 2772): `next()` is read again and the old timer is dropped. */
  rearm(code: string): void { this.rearmers.get(code)?.(); }

  /** One tick. Public so a handler can be started by hand (a test, an admin run) through the same rules. Never throws in ON mode. */
  async dispatch(code: string, fn: JobHandler, opts: JobOpts = {}): Promise<unknown> {
    const gate = await this.gate(code);
    if (gate === 'legacy') return fn();
    if (gate === 'off') return undefined;
    return this.guarded(code, fn, opts);
  }

  /** 'legacy' = engine OFF (or unreadable): run as before; 'off' = the registry switched this code off; 'run' = go through the engine. */
  private async gate(code: string): Promise<'legacy' | 'off' | 'run'> {
    try {
      // door rule: job_engine_on() is a signed-context reader, so the switch is read inside a signed job context (boot_config), never on the bare client
      const r = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('boot_config'));
        return tx.$queryRaw<{ eng: boolean; en: boolean }[]>`SELECT job_engine_on() AS eng, job_enabled(${code}::text) AS en`;
      });
      if (!r[0]?.eng) return 'legacy';
      return r[0].en ? 'run' : 'off';
    } catch (e) {
      this.log.warn(`engine switch unreadable for ${code}: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      return 'legacy';
    }
  }

  private lockKey(code: string): bigint {
    return createHash('sha256').update(`job-engine:${code}`).digest().readBigInt64BE(0);
  }

  private async guarded(code: string, fn: JobHandler, opts: JobOpts): Promise<unknown> {
    let out: unknown;
    try {
      await this.db.client.$transaction(async (tx) => {
        const got = opts.perInstance || (await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(${this.lockKey(code)}::bigint) AS ok`)[0]?.ok;
        if (!got) return;                                   // another instance runs this tick
        const id = opts.ownRun ? null : await this.start(code);
        try {
          out = await fn();
          await this.finish(id, 'ok', typeof out === 'number' ? out : null, null);
        } catch (e) {
          const msg = e instanceof Error ? (e.message.split('\n')[0] ?? 'failed') : 'failed';
          await this.finish(id, 'failed', null, msg);
          this.log.warn(`${code} failed: ${msg}`);
        }
      }, { maxWait: 10_000, timeout: 600_000 });
    } catch (e) {
      this.log.warn(`${code}: lock failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
    return out;
  }

  private async start(code: string): Promise<string | null> {
    try {
      const r = await this.db.client.$queryRaw<{ id: string }[]>`SELECT job_run_start(${ENGINE_RUN_PREFIX + code}::text, ${hostname().slice(0, 100)}::text)::text AS id`;
      return r[0]?.id ?? null;
    } catch { return null; }
  }

  private async finish(id: string | null, outcome: 'ok' | 'failed', rows: number | null, error: string | null): Promise<void> {
    if (!id) return;
    try {
      await this.db.client.$executeRaw`SELECT job_run_finish(${id}::uuid, ${outcome}::text, ${rows}::bigint, ${error}::text, NULL::jsonb)`;
    } catch { /* recording never throws */ }
  }
}
