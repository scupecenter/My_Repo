import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';

/**
 * SMS as a channel of the central notifications unit (C1-6, migration 10282). The unit queues one delivery row
 * per recipient; the provider adapter (connected in Connect) picks pending rows up and reports sent/failed. Only
 * the name of the stored provider secret is kept in settings — no credential value is stored anywhere here.
 */
const phoneSchema = z.string().regex(/^\+[1-9][0-9]{6,14}$/);

const settingsSchema = z.object({
  enabled: z.boolean(),
  provider: z.string().trim().max(80),
  sender_id: z.string().trim().max(80),
  provider_secret_ref: z.string().trim().max(120),
  monthly_cap_per_recipient: z.number().int().min(1).max(100),
  templates: z.object({ ar: z.string().max(500), en: z.string().max(500) }).strict(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const markSchema = z.object({
  status: z.enum(['sent', 'failed']),
  error: z.string().max(500).optional(),
}).strict();

@Injectable()
export class SmsChannelService {
  constructor(private readonly db: DbService) {}

  /** GET /notifications/sms/settings: the SMS switch, provider, sender id, cap and templates. */
  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT notifications_sms_json() AS j`);
  }

  /** PUT /notifications/sms/settings: the System Admin switch (reason, If-Match, audited). */
  async setSettings(ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(settingsSchema, raw);
    return this.one(Prisma.sql`SELECT admin_set_notifications_sms(${b.enabled}::boolean, ${b.provider}::text, ${b.sender_id}::text, ${b.provider_secret_ref}::text, ${b.monthly_cap_per_recipient}::int, ${JSON.stringify(b.templates)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
  }

  /** POST /notifications/sms/opt-in: the caller's explicit consent for one number. */
  async optIn(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ phone: phoneSchema, opted_in: z.boolean() }).strict(), raw);
    return this.one(Prisma.sql`SELECT sms_opt_in(${b.phone}::text, ${b.opted_in}::boolean) AS j`);
  }

  /** POST /notifications/sms/test: a test message to one opted-in number (queued for the provider adapter). */
  async test(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ phone: phoneSchema, template_key: z.enum(['ar', 'en']) }).strict(), raw);
    return this.one(Prisma.sql`SELECT sms_send_test(${b.phone}::text, ${b.template_key}::text) AS j`);
  }

  /** POST /notifications/sms/send-alert: queue the alert SMS to the opted-in subscribers of one alert. */
  async sendAlert(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ alert_key: z.string().trim().min(1).max(120), title: z.string().trim().min(1).max(200), template_key: z.enum(['ar', 'en']) }).strict(), raw);
    return this.one(Prisma.sql`SELECT sms_send_alert(${b.alert_key}::text, ${b.title}::text, ${b.template_key}::text) AS j`);
  }

  /** POST /notifications/sms/deliveries/:id/mark: the provider adapter reports sent/failed (System Admin only). */
  async mark(id: string, raw: unknown): Promise<Record<string, unknown>> {
    const u = parse(z.string().uuid(), id);
    const b = parse(markSchema, raw);
    return this.one(Prisma.sql`SELECT sms_mark(${u}::uuid, ${b.status}::text, ${b.error ?? null}::text) AS j`);
  }

  /** GET /notifications/sms/deliveries: the delivery log (phones masked). */
  async deliveries(limit: number): Promise<Record<string, unknown>> {
    const n = parse(z.number().int().min(1).max(200), limit);
    return this.one(Prisma.sql`SELECT sms_deliveries_json(${n}::int) AS j`);
  }

  private async one(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    await this.db.tx.$executeRaw`SAVEPOINT sms_channel_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT sms_channel_call`;
      return (rows[0] as { j: Record<string, unknown> }).j;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sms_channel_call`;
      throw p;
    }
  }
}
