import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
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
export abstract class RefreshingSettingService implements OnModuleInit, OnModuleDestroy {
  protected readonly log: Logger;
  private readonly code: string;

  protected constructor(
    protected readonly db: DbService,
    loggerName: string,
  ) {
    this.log = new Logger(loggerName);
    this.code = 'refresh_' + loggerName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }

  onModuleInit(): void {
    void this.refresh();
    unifiedScheduler.register(this.code, 30_000, () => this.refresh());
  }

  onModuleDestroy(): void {
    unifiedScheduler.unregister(this.code);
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
