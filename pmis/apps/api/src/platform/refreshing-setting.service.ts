import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { DbService } from '../db/db.service';

export interface UpdatedBy {
  id: string;
  display_name: string;
  employee_id: string | null;
}

/**
 * One owner for the settings services that keep an in-code copy fresh
 * (jscpd wave 3): refresh on module init and every 30 seconds on an
 * unref'd timer, keep the last values when a refresh fails, and resolve
 * the updated-by user the same way. Each service keeps its own door,
 * permission check and apply function.
 */
/**
 * The settings poll cadence: a fallback, not the change channel.
 * settings_changed (the database trigger) is the event; this 30 s refresh
 * only bounds staleness for the in-process caches (ops limits, job hours,
 * file limits) if an event is ever missed. One constant, one cadence.
 */
export const SETTINGS_POLL_MS = 30_000;

export abstract class RefreshingSettingService implements OnModuleInit, OnModuleDestroy {
  protected readonly log: Logger;
  private timer: NodeJS.Timeout | undefined;

  protected constructor(
    protected readonly db: DbService,
    loggerName: string,
  ) {
    this.log = new Logger(loggerName);
  }

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), SETTINGS_POLL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the effective values outside any request. A failure keeps the previous values. */
  abstract refresh(): Promise<void>;

  protected warnKeep(e: unknown, what: string): void {
    this.log.warn(`could not read ${what}, keeping the last values: ${(e as Error).message}`);
  }

  protected async updatedBy(id: string | null): Promise<UpdatedBy | null> {
    if (!id) return null;
    const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${id}::uuid`;
    return { id, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
  }
}
