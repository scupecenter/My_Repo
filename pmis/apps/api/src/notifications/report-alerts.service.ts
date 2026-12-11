import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { Observable, interval, startWith, switchMap } from 'rxjs';
import { map } from 'rxjs/operators';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';

/**
 * Instant (event-driven) report alerts (C1-6, migration 10281). System events re-evaluate the linked alerts at
 * once, with dwell, cooldown, mute and a per-recipient hourly rate limit enforced by the database; firing goes
 * through the one shared engine (notify_emit, kind report_alert_instant). The live strip is a poll-backed SSE
 * feed of the open hits (alert keys and states only, no recipients).
 */
const evaluateSchema = z.object({
  report_key: z.string().trim().min(1).max(120),
  value: z.record(z.string(), z.unknown()).default({}),
  title: z.string().trim().min(1).max(200),
  dwell_seconds: z.number().int().min(0).max(3600).optional(),
  cooldown_seconds: z.number().int().min(0).max(86400).optional(),
}).strict();

const muteSchema = z.object({
  until: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const settingsSchema = z.object({
  enabled: z.boolean(),
  rate_limit_per_recipient_per_hour: z.number().int().min(1).max(100),
  default_dwell_seconds: z.number().int().min(0).max(3600),
  default_cooldown_seconds: z.number().int().min(0).max(86400),
  reason: z.string().trim().min(3).max(1000),
}).strict();

@Injectable()
export class ReportAlertsService {
  constructor(private readonly db: DbService) {}

  /** GET /reports/alerts/settings: the instant-alert switch, rate limit, dwell and cooldown. */
  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT reports_instant_alerts_json() AS j`);
  }

  /** PUT /reports/alerts/settings: the System Admin switch (reason, If-Match, audited). */
  async setSettings(ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(settingsSchema, raw);
    return this.one(Prisma.sql`SELECT admin_set_reports_instant_alerts(${b.enabled}::boolean, ${b.rate_limit_per_recipient_per_hour}::int, ${b.default_dwell_seconds}::int, ${b.default_cooldown_seconds}::int, ${b.reason}::text, ${version}::int) AS j`);
  }

  /** POST /reports/alerts/:alertKey/evaluate: a system event re-evaluates one alert at once. */
  async evaluate(alertKey: string, raw: unknown): Promise<Record<string, unknown>> {
    const key = parse(z.string().trim().min(1).max(120), alertKey);
    const b = parse(evaluateSchema, raw);
    return this.one(Prisma.sql`SELECT report_alert_evaluate(${key}::text, ${b.report_key}::text, ${JSON.stringify(b.value)}::jsonb, ${b.title}::text, ${b.dwell_seconds ?? null}::int, ${b.cooldown_seconds ?? null}::int) AS j`);
  }

  /** GET /reports/alerts/open: the open instant hits (keys and states only) for the live strip. */
  async open(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT report_alert_hits_open_json() AS j`);
  }

  /** GET /reports/alerts/hits: the instant-hits log for one report. */
  async hits(reportKey: string, limit: number): Promise<Record<string, unknown>> {
    const key = parse(z.string().trim().min(1).max(120), reportKey);
    const n = parse(z.number().int().min(1).max(200), limit);
    return this.one(Prisma.sql`SELECT report_alert_hits_json(${key}::text, ${n}::int) AS j`);
  }

  /** POST /reports/alerts/:alertKey/mute: mute one alert until an instant (reason, audited). */
  async mute(alertKey: string, raw: unknown): Promise<Record<string, unknown>> {
    const key = parse(z.string().trim().min(1).max(120), alertKey);
    const b = parse(muteSchema, raw);
    return this.one(Prisma.sql`SELECT report_alert_mute(${key}::text, ${b.until}::timestamptz, ${b.reason}::text) AS j`);
  }

  /** POST /reports/alerts/:alertKey/subscribe: subscribe the caller to one alert. */
  async subscribe(alertKey: string, reportKey: string): Promise<Record<string, unknown>> {
    const key = parse(z.string().trim().min(1).max(120), alertKey);
    const rep = parse(z.string().trim().min(1).max(120), reportKey);
    return this.one(Prisma.sql`SELECT report_alert_subscribe(${key}::text, ${rep}::text) AS j`);
  }

  /** DELETE /reports/alerts/:alertKey/subscribe: unsubscribe the caller from one alert. */
  async unsubscribe(alertKey: string): Promise<Record<string, unknown>> {
    const key = parse(z.string().trim().min(1).max(120), alertKey);
    return this.one(Prisma.sql`SELECT report_alert_unsubscribe(${key}::text) AS j`);
  }

  /** GET /reports/alerts/stream: the live strip (open hits, keys and states only), refreshed every 30 seconds. */
  stream(): Observable<{ data: unknown }> {
    return interval(30_000).pipe(
      startWith(0),
      switchMap(() => this.db.client.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_alert_hits_open_json() AS j`)),
      map((rows) => ({ data: (rows[0] as { j: unknown }).j })),
    );
  }

  private async one(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    await this.db.tx.$executeRaw`SAVEPOINT report_alerts_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_alerts_call`;
      return (rows[0] as { j: Record<string, unknown> }).j;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT report_alerts_call`;
      throw p;
    }
  }
}
