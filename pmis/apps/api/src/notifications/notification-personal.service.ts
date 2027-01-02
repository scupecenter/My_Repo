import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';

type Json = Record<string, unknown>;

// 9651: the per-type choice covers every channel (the eight of the matrix plus admin-defined custom_*).
const typeChoice = z.record(
  z.string().regex(/^(in_app|email|sms|whatsapp|telegram|web_push|webhook|chat|custom_[a-z][a-z0-9_]{1,39})$/),
  z.boolean(),
);
const prefsSchema = z
  .object({
    types: z.record(z.string().min(1).max(80), typeChoice).optional(),
    /** the personal digest choice (FINAL-T5): default, daily, weekly, off */
    digest_frequency: z.enum(['default', 'daily', 'weekly', 'off']).optional(),
    /** channels the person does not want on their own phone (N-063): whatsapp, sms */
    channel_optout: z.array(z.enum(['whatsapp', 'sms', 'telegram', 'web_push'])).max(4).optional(),
    /** personal digest schedule (9652): hour 0-23 and weekly weekday 0-6; null = the organisation policy */
    digest_hour: z.number().int().min(0).max(23).nullable().optional(),
    digest_weekday: z.number().int().min(0).max(6).nullable().optional(),
    channel_optout: z.array(z.enum(['whatsapp', 'sms'])).max(2).optional(),
    dnd: z
      .object({
        enabled: z.boolean().optional(),
        start: z.number().int().min(0).max(1439).optional(),
        end: z.number().int().min(0).max(1439).optional(),
        days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
        timezone: z.string().max(64).nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const snoozeSchema = z.object({ until: z.string().datetime({ offset: true }).nullable() }).strict();
const orgSchema = z
  .object({
    allow_personal: z.boolean().optional(),
    allow_dnd: z.boolean().optional(),
    dedupe_minutes: z.number().int().min(0).max(1440).optional(),
    decision_retention_days: z.number().int().min(1).max(365).optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();

const quietSchema = z
  .object({
    quiet_summary: z.boolean().optional(), channel_digest: z.boolean().optional(),
    channel_digest_hour: z.number().int().min(0).max(23).optional(),
    channel_digest_weekday: z.number().int().min(0).max(6).optional(),
    channel_digest_channels: z.array(z.enum(['sms', 'whatsapp', 'telegram', 'web_push'])).max(4).optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();
const channelFailureSchema = z
  .object({
    enabled: z.boolean().optional(),
    escalate_after_dead: z.number().int().min(1).max(100).optional(),
    notify_system_admins: z.boolean().optional(),
    automation_event: z.boolean().optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();
const alertDedupeSchema = z
  .object({
    enabled: z.boolean().optional(),
    window_minutes: z.number().int().min(1).max(10080).optional(),
    grouping_keys: z.array(z.enum(['kind', 'title', 'link', 'task', 'channel', 'module', 'region'])).min(1).max(7).optional(),
    /** Urgent alerts and required escalation always bypass grouping; this cannot be switched off. */
    urgent_bypass: z.literal(true).optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();
const escSchema = z
  .object({
    steps: z
      .array(
        z
          .object({
            kind: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
            after_hours: z.number().int().min(1).max(720),
            to_manager: z.boolean().optional(),
            to_role: z.string().min(1).max(80).optional(),
            max_steps: z.number().int().min(1).max(5).optional(),
            /** 9652 per-step channel/method + quiet-hours respect; defaults keep the 1008 behaviour (off) */
            channels: z.array(z.string().regex(/^(in_app|email|sms|whatsapp|telegram|web_push|webhook|chat|custom_[a-z][a-z0-9_]{1,39})$/)).max(12).optional(),
            method: z.enum(['in_app_only', 'in_app_and_channels']).optional(),
            respect_quiet_hours: z.boolean().optional(),
            quiet_hours_action: z.enum(['defer', 'in_app_only']).optional(),
          })
          .strict(),
      )
      .max(20),
    reason: z.string().min(3).max(500),
  })
  .strict();

/** Personal notification choices, snooze, test notice and decisions (contract 0.15.531, migration 0583). The database decides; every door works on the caller's own row. */
@Injectable()
export class NotificationPersonalService extends DoorService {
  constructor(db: DbService) {
    super(db, {
      preconditionDetail: 'The settings changed since you read them. Reload and try again.',
      extra: (msg) =>
        /wait 30 seconds/.test(msg)
          ? new ProblemException(429, 'rate_limited', { detail: 'Wait 30 seconds between tests.' })
          : /switched off by the administrator/.test(msg)
            ? new ProblemException(403, 'field_read_only', { detail: 'The administrator switched personal notification settings off.' })
            : null,
    });
  }


  async mine(_auth: AuthContext): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    const prefs = await this.run<Json>(Prisma.sql`SELECT notif_my_prefs() AS r`);
    const schedule = await this.run<Json>(Prisma.sql`SELECT notif_my_digest_schedule_get() AS r`);
    return { ...prefs, digest_hour: schedule.digest_hour ?? null, digest_weekday: schedule.digest_weekday ?? null };
  }

  async save(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    const b = parse(prefsSchema, raw);
    const types = b.types === undefined ? null : JSON.stringify(b.types);
    const dnd = b.dnd === undefined ? null : JSON.stringify(b.dnd);
    if (b.digest_frequency !== undefined) await this.run<unknown>(Prisma.sql`SELECT notif_my_digest_set(${b.digest_frequency}::text) AS r`);
    const optout = b.channel_optout === undefined ? null : `{${b.channel_optout.join(',')}}`;
    if (optout !== null) await this.run<unknown>(Prisma.sql`SELECT notif_my_channel_optout_set(${optout}::text[]) IS NULL AS r`);
    if (b.digest_hour !== undefined || b.digest_weekday !== undefined) {
      await this.run<unknown>(Prisma.sql`SELECT notif_my_digest_schedule_set(${b.digest_hour ?? null}::integer, ${b.digest_weekday ?? null}::integer) AS r`);
    }
    const saved = await this.run<Json>(Prisma.sql`SELECT notif_my_prefs_set(${types}::jsonb, ${dnd}::jsonb, ${version}::integer) AS r`);
    const schedule = await this.run<Json>(Prisma.sql`SELECT notif_my_digest_schedule_get() AS r`);
    return { ...saved, digest_hour: schedule.digest_hour ?? null, digest_weekday: schedule.digest_weekday ?? null };
    if (optout !== null) await this.run<unknown>(Prisma.sql`SELECT notif_my_channel_optout_set(${optout}::text[]) AS r`);
    return this.run<Json>(Prisma.sql`SELECT notif_my_prefs_set(${types}::jsonb, ${dnd}::jsonb, ${version}::integer) AS r`);
  }

  snooze(_auth: AuthContext, raw: unknown): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    const b = parse(snoozeSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT notif_my_snooze(${b.until}::timestamptz) AS r`);
  }

  test(_auth: AuthContext): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    return this.run<Json>(Prisma.sql`SELECT notif_my_test() AS r`);
  }

  decisions(_auth: AuthContext): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    return this.run<Json>(Prisma.sql`SELECT notif_my_decisions(50) AS r`);
  }

  org(_auth: AuthContext): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    return this.run<Json>(Prisma.sql`SELECT notif_personal_get() AS r`);
  }

  saveOrg(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    const { reason, ...cfg } = parse(orgSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT notif_personal_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }

  quietSummary(_auth: AuthContext): Promise<Json> {
    void _auth;
    return this.run<Json>(Prisma.sql`SELECT notif_quiet_summary_get() AS r`);
  }

  saveQuietSummary(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth;
    const { reason, ...cfg } = parse(quietSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT notif_quiet_summary_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }

  channelFailure(_auth: AuthContext): Promise<Json> {
    void _auth;
    return this.run<Json>(Prisma.sql`SELECT notif_channel_failure_get() AS r`);
  }

  saveChannelFailure(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth;
    const { reason, ...cfg } = parse(channelFailureSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT notif_channel_failure_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }

  alertDedupe(_auth: AuthContext): Promise<Json> {
    void _auth;
    return this.run<Json>(Prisma.sql`SELECT notif_alert_dedupe_get() AS r`);
  }

  saveAlertDedupe(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth;
    const { reason, ...cfg } = parse(alertDedupeSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT notif_alert_dedupe_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }

  escalation(_auth: AuthContext): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    return this.run<Json>(Prisma.sql`SELECT notif_escalation_get() AS r`);
  }

  saveEscalation(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    const { steps, reason } = parse(escSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT notif_escalation_set(${JSON.stringify(steps)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }
}
