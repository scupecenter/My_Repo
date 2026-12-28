import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import type { AppConfig } from '../config/config';
import type { DbService } from '../db/db.service';

/**
 * One owner for the interval job services (jscpd wave 3): start the
 * timer on bootstrap only when jobs are enabled, unref it, and on
 * destroy clear it and wait for the in-flight run. Each service keeps
 * its tick body, interval and logger name.
 */
export abstract class TickingJobService implements OnApplicationBootstrap, OnModuleDestroy {
  protected readonly log: Logger;
  protected timer: NodeJS.Timeout | undefined;
  protected busy: Promise<unknown> | null = null;

  protected constructor(
    protected readonly db: DbService,
    loggerName: string,
    protected readonly config: AppConfig,
    private readonly intervalMs: number,
    private readonly alwaysRun = false,
  ) {
    this.log = new Logger(loggerName);
  }

  protected abstract tick(): void;

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled && !this.alwaysRun) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.busy) await this.busy.catch(() => undefined);
  }
}
