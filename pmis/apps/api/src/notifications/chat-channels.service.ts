import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';

/**
 * Slack, Teams and WhatsApp as channels of the central notifications unit (C1-6, migration 10283). Each channel
 * is switched separately with its own stop switch; the unit queues one delivery row per channel, and a failure in
 * one channel is logged and tells the owner without dropping the other channels. Only the names of the stored
 * secrets are kept in settings — no credential value is stored anywhere here.
 */
const channelSchema = z.enum(['slack', 'teams', 'whatsapp']);
const channelCfgSchema = z.object({
  enabled: z.boolean(),
  workspace: z.string().max(120).optional(),
  channel: z.string().max(120).optional(),
  team: z.string().max(120).optional(),
  provider: z.string().max(80).optional(),
  template_name: z.string().max(120).optional(),
  secret_ref: z.string().max(120).optional(),
}).strict();

const settingsSchema = z.object({
  enabled: z.boolean(),
  slack: channelCfgSchema,
  teams: channelCfgSchema,
  whatsapp: channelCfgSchema,
  rate_limit_per_hour: z.number().int().min(1).max(200),
  templates: z.object({ slack: z.string().max(1000), teams: z.string().max(1000), whatsapp: z.string().max(1000) }).strict(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const markSchema = z.object({
  status: z.enum(['sent', 'failed']),
  error: z.string().max(500).optional(),
}).strict();

@Injectable()
export class ChatChannelsService {
  constructor(private readonly db: DbService) {}

  /** GET /notifications/channels/settings: the three channel switches, links, rate limit and templates. */
  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT notifications_channels_json() AS j`);
  }

  /** PUT /notifications/channels/settings: the System Admin switch (reason, If-Match, audited). */
  async setSettings(ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(settingsSchema, raw);
    return this.one(Prisma.sql`SELECT admin_set_notifications_channels(${b.enabled}::boolean, ${JSON.stringify(b.slack)}::jsonb, ${JSON.stringify(b.teams)}::jsonb, ${JSON.stringify(b.whatsapp)}::jsonb, ${b.rate_limit_per_hour}::int, ${JSON.stringify(b.templates)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
  }

  /** POST /notifications/channels/send: queue one delivery on one channel. */
  async send(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ channel: channelSchema, report_key: z.string().trim().min(1).max(120), recipient_key: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(2000) }).strict(), raw);
    return this.one(Prisma.sql`SELECT channel_send(${b.channel}::text, ${b.report_key}::text, ${b.recipient_key}::text, ${b.body}::text) AS j`);
  }

  /** POST /notifications/channels/test: a test message on one channel (queued for the channel adapter). */
  async test(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ channel: channelSchema, target: z.string().trim().min(1).max(200) }).strict(), raw);
    return this.one(Prisma.sql`SELECT channel_test(${b.channel}::text, ${b.target}::text) AS j`);
  }

  /** POST /notifications/channels/deliveries/:id/mark: the channel adapter reports sent/failed (System Admin only). */
  async mark(id: string, raw: unknown): Promise<Record<string, unknown>> {
    const u = parse(z.string().uuid(), id);
    const b = parse(markSchema, raw);
    return this.one(Prisma.sql`SELECT channel_mark(${u}::uuid, ${b.status}::text, ${b.error ?? null}::text) AS j`);
  }

  /** GET /notifications/channels/deliveries: the per-channel delivery log. */
  async deliveries(reportKey: string | undefined, limit: number): Promise<Record<string, unknown>> {
    const rep = reportKey === undefined ? null : parse(z.string().trim().min(1).max(120), reportKey);
    const n = parse(z.number().int().min(1).max(200), limit);
    return this.one(Prisma.sql`SELECT channel_deliveries_json(${rep}::text, ${n}::int) AS j`);
  }

  /** GET /notifications/channels/prefs: the caller's recipient-to-channel links. */
  async prefs(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT channel_prefs_json() AS j`);
  }

  /** PUT /notifications/channels/prefs: the caller's preferred target for one channel. */
  async savePref(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ channel: channelSchema, target: z.string().trim().min(1).max(200), enabled: z.boolean().optional() }).strict(), raw);
    return this.one(Prisma.sql`SELECT channel_pref_save(${b.channel}::text, ${b.target}::text, ${b.enabled ?? true}::boolean) AS j`);
  }

  private async one(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    await this.db.tx.$executeRaw`SAVEPOINT chat_channels_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT chat_channels_call`;
      return (rows[0] as { j: Record<string, unknown> }).j;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT chat_channels_call`;
      throw p;
    }
  }
}
