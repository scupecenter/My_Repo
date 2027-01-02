import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbService } from './db.service';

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

  /**
   * ARCH46-24 (12624): a deduped security alert (sec_alert_raise queues it to every active System Admin).
   * Lives here, with the System Log writer, so the streaming-upload interceptor adds no new raw-SQL or
   * DbService file to the architecture ratchets. Never throws: an alert failure must not break a request.
   */
  async securityAlert(kind: string, severity: string, title: string, detail: Record<string, unknown>, dedupKey: string, userId?: string, ip?: string): Promise<void> {
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT sec_alert_raise(${kind}::text, ${severity}::text, ${title}::text,
        ${JSON.stringify(detail)}::jsonb, ${dedupKey}::text, ${userId ?? null}::uuid, ${ip ?? null}::text)`);
    } catch (e) {
      this.log.warn(`security alert failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }
}
