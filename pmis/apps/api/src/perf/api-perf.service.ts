import { HttpException, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import {
  API_PERF_DEFAULTS, RequestPerf, aggregateViolations, isExcludedRoute, mergeApiPerfSettings,
  routeTemplate, runWithPerf,
  type ApiPerfSettings, type PerfSample, type PerfViolation,
} from '../common/api-perf';

/**
 * Owns the measurement buffer and its flush (migration 11987). Samples and
 * violations are buffered in memory and written in one batch by the signed
 * job door perf_record_batch(), so measuring a request never adds a database
 * round trip to that request and the flush itself is never measured.
 * Percentiles are computed in the database over the sampled rows only;
 * violation rows are stored unsampled so they never bias the percentiles.
 * A failed flush drops the batch (counted in the log line) rather than
 * growing memory without bound or failing user requests.
 */
@Injectable()
export class ApiPerfService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('ApiPerf');
  private cfg: ApiPerfSettings = { ...API_PERF_DEFAULTS };
  private cfgLoadedAt = 0;
  private samples: PerfSample[] = [];
  private violations: PerfViolation[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;
  droppedBatches = 0;

  constructor(private readonly db: DbService) {}

  onApplicationBootstrap(): void {
    void this.refreshConfig(true);
    this.schedule();
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    const delay = Math.max(1, this.cfg.flush_interval_seconds) * 1000;
    this.timer = setTimeout(() => {
      void this.flush().finally(() => this.schedule());
    }, delay);
    this.timer.unref();
  }

  /** The live settings; re-read from the database door on the refresh cadence, defaults until then. */
  settings(): ApiPerfSettings {
    if (Date.now() - this.cfgLoadedAt > this.cfg.config_refresh_seconds * 1000) void this.refreshConfig();
    return this.cfg;
  }

  async refreshConfig(force = false): Promise<ApiPerfSettings> {
    if (!force && Date.now() - this.cfgLoadedAt <= this.cfg.config_refresh_seconds * 1000) return this.cfg;
    this.cfgLoadedAt = Date.now();
    try {
      const rows = await this.db.client.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT perf_cfg() AS j`);
      this.cfg = mergeApiPerfSettings(rows[0]?.j);
    } catch {
      /* the defaults stand until the migration is applied */
    }
    return this.cfg;
  }

  /**
   * Runs one request under measurement when enabled and not excluded.
   * Sampling decides only whether the sample row is stored; violations
   * (N+1, budget) are always recorded, sampled or not.
   */
  async measure<T>(
    method: string,
    template: string | undefined,
    rawPath: string,
    statusOf: () => number,
    fn: () => Promise<T>,
    random: () => number = Math.random,
  ): Promise<T> {
    const cfg = this.settings();
    if (!cfg.enabled) return fn();
    const route = routeTemplate(template, rawPath);
    if (isExcludedRoute(route, cfg.excluded_routes)) return fn();
    const sampled = random() * 100 < cfg.sample_rate_percent;
    const perf = new RequestPerf(method.toUpperCase().slice(0, 10), route, cfg, sampled);
    let status = statusOf();
    try {
      return await runWithPerf(perf, fn);
    } catch (e) {
      // The exception filter sets the response status after the interceptor,
      // so the status class of a failed request comes from the error itself.
      status = e instanceof HttpException ? e.getStatus() : 500;
      throw e;
    } finally {
      const sample = perf.finish(status);
      if (sample.sampled || perf.violations.length) this.buffer(sample, perf.violations);
    }
  }

  private buffer(sample: PerfSample, violations: PerfViolation[]): void {
    if (this.samples.length >= this.cfg.max_buffer_samples) {
      // Keep violations even when the sample buffer is full: drop the oldest sample.
      this.samples.shift();
    }
    this.samples.push(sample);
    this.violations.push(...violations);
    if (this.violations.length > this.cfg.max_buffer_samples)
      this.violations.splice(0, this.violations.length - this.cfg.max_buffer_samples);
    if (this.samples.length >= this.cfg.max_buffer_samples) void this.flush();
  }

  /** Writes the buffered batch through the signed job door. Never throws. */
  async flush(): Promise<number> {
    if (this.flushing || (!this.samples.length && !this.violations.length)) return 0;
    this.flushing = true;
    const samples = this.samples;
    const violations = aggregateViolations(this.violations);
    this.samples = [];
    this.violations = [];
    try {
      const payload = JSON.stringify({ samples, violations });
      const n = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('api_perf_flush'));
        const rows = await tx.$queryRaw<{ n: number }[]>`SELECT perf_record_batch(${payload}::jsonb) AS n`;
        return Number(rows[0]?.n ?? 0);
      }, { maxWait: 10_000, timeout: 60_000 });
      return n;
    } catch (e) {
      this.droppedBatches += 1;
      this.log.warn(`api perf flush dropped ${samples.length} samples: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      return 0;
    } finally {
      this.flushing = false;
    }
  }

  /** Test and shutdown hook: the buffered counts, without touching the database. */
  buffered(): { samples: number; violations: number } {
    return { samples: this.samples.length, violations: this.violations.length };
  }
}
