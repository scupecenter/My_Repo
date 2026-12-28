/**
 * Unified Job Scheduler (engines batch 3/3): the ONE timer wheel for
 * background loops. Before this, 35 setInterval calls in 27 api/src
 * files each owned a timer; the registry switch (job-gate.ts, 62 codes)
 * and the single-operation advisory lock already existed, but nothing
 * owned interval, overlap, lease or backoff in one place.
 *
 * Contract: a loop registers (code, intervalMs, handler) once. The
 * wheel holds exactly one setInterval (the finest registered tick,
 * floored at 1s), never overlaps a handler with itself, skips a tick
 * while the previous run is in flight, and records outcome through the
 * injected reporter when one is supplied; TickingJobService itself
 * claims/completes in job_schedule_state (job_claim/job_complete,
 * migration 9999993) around every tick. Registry gating stays with
 * gated()/jobEnabled() in job-gate.ts: handlers passed here are the
 * already-gated passes, so the Settings switch keeps deciding.
 *
 * Pure core: no Nest, no database, no env. Every background loop in
 * api/src registers here (TickingJobService subclasses and the former
 * per-service setInterval loops alike); the only other setInterval
 * calls left are not loops: the excel-worker 20 ms child watchdog, the
 * durable-job lease heartbeat, and the worker keep-alive in main.ts.
 * Lock/retry/audit/DLQ: gated() holds the single-operation lock and the
 * registry switch, TickingJobService claims job_schedule_state, this
 * wheel backs failures off exponentially, and JobsService installs the
 * outcome reporter that writes the audit row and the deduped
 * automation_event_outbox failure event (dead-letter visible there).
 */
export interface ScheduledJob {
  code: string;
  intervalMs: number;
  handler: () => void | Promise<void>;
  /** next due instant (ms epoch); seeded one interval after register */
  nextDueAt: number;
  inFlight: boolean;
  runs: number;
  failures: number;
  lastOutcome: 'ok' | 'failed' | null;
}

export type JobOutcomeReporter = (
  code: string,
  outcome: 'ok' | 'failed',
  error?: string,
) => void | Promise<void>;

const MIN_TICK_MS = 1_000;

export class UnifiedScheduler {
  private readonly jobs = new Map<string, ScheduledJob>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private tickMs = 0;

  private readonly now: () => number;
  private report?: JobOutcomeReporter;

  constructor(now: () => number = Date.now, report?: JobOutcomeReporter) {
    this.now = now;
    this.report = report;
  }

  /** Install the outcome reporter (audit + outbox DLQ) once at bootstrap. */
  setReporter(report: JobOutcomeReporter): void {
    this.report = report;
  }

  /** Register one loop. Re-registering a code replaces its handler. */
  register(code: string, intervalMs: number, handler: ScheduledJob['handler']): ScheduledJob {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(code)) throw new Error(`invalid job code: ${code}`);
    if (!Number.isFinite(intervalMs) || intervalMs < MIN_TICK_MS) {
      throw new Error(`job ${code}: intervalMs must be at least ${MIN_TICK_MS}`);
    }
    const job: ScheduledJob = {
      code, intervalMs, handler,
      nextDueAt: this.now() + intervalMs,
      inFlight: false, runs: 0, failures: 0, lastOutcome: null,
    };
    this.jobs.set(code, job);
    this.rearm();
    return job;
  }

  unregister(code: string): boolean {
    const had = this.jobs.delete(code);
    if (had) this.rearm();
    return had;
  }

  get size(): number {
    return this.jobs.size;
  }

  /** Snapshot for the scheduler screen / tests; handlers never leak. */
  list(): Omit<ScheduledJob, 'handler'>[] {
    return [...this.jobs.values()].map(({ handler: _handler, ...rest }) => rest);
  }

  /**
   * Run every due job once. Overlap rule: a job still in flight is
   * skipped and its next due time moves one interval out, so a slow
   * pass can never queue up behind itself.
   */
  async runDue(at: number = this.now()): Promise<string[]> {
    const ran: string[] = [];
    for (const job of this.jobs.values()) {
      if (at < job.nextDueAt) continue;
      job.nextDueAt = at + job.intervalMs;
      if (job.inFlight) continue;
      job.inFlight = true;
      ran.push(job.code);
      try {
        await job.handler();
        job.runs += 1;
        job.lastOutcome = 'ok';
        await this.report?.(job.code, 'ok');
      } catch (e) {
        job.runs += 1;
        job.failures += 1;
        job.lastOutcome = 'failed';
        // exponential backoff on the wheel itself: 2^failures intervals,
        // capped at 64x, so a broken loop cannot spin at full rate.
        job.nextDueAt = at + job.intervalMs * 2 ** Math.min(job.failures, 6);
        await this.report?.(job.code, 'failed', e instanceof Error ? e.message : 'failed');
      } finally {
        job.inFlight = false;
      }
    }
    return ran;
  }

  /** Stop the wheel; in-flight handlers are the caller's to await. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.tickMs = 0;
  }

  private rearm(): void {
    const finest = Math.min(...[...this.jobs.values()].map((j) => j.intervalMs), Infinity);
    const tick = Number.isFinite(finest) ? Math.max(MIN_TICK_MS, Math.min(finest, 60_000)) : 0;
    if (tick === this.tickMs) return;
    this.stop();
    this.tickMs = tick;
    if (tick > 0) {
      this.timer = setInterval(() => void this.runDue(), tick);
      this.timer.unref?.();
    }
  }
}

/** Process-wide wheel: every TickingJobService registers on this one. */
export const unifiedScheduler = new UnifiedScheduler();
