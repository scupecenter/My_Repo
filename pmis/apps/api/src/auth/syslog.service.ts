/** The system-log writer is owned in common (the problem filter writes through it) so common never imports from auth; re-exported here so existing imports and the provider token are unchanged. */
export * from '../db/syslog.service';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** System Log writer (table system_log). Never throws: a logging failure must not break a request. */
@Injectable()
export class SyslogService {
  private readonly log = new Logger('Syslog');

  constructor(private readonly db: DbService) {}

  /**
   * Writes through the ambient request transaction when there is one (so a rolled-back request leaves no row),
   * otherwise through its own autocommit statement.
   */
  async write(level: LogLevel, message: string, context: Record<string, unknown> = {}, userId?: string, requestId?: string, source = 'api'): Promise<void> {
    try {
      const json = JSON.stringify(context);
      // migration 0045: sham_app cannot insert into system_log; log_system_write (owner sham_definer) does
      await this.db.tx.$executeRaw(Prisma.sql`SELECT log_system_write(${level}::text, ${source}::text, ${message}::text, ${json}::jsonb, ${userId ?? null}::uuid, ${requestId ?? null}::text)`);
    } catch (e) {
      this.log.warn(`system log write failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }
}
