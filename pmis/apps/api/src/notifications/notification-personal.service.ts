import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;

const typeChoice = z.object({ in_app: z.boolean().optional(), email: z.boolean().optional() }).strict();
const prefsSchema = z
  .object({
    types: z.record(z.string().min(1).max(80), typeChoice).optional(),
    /** the personal digest choice (FINAL-T5): default, daily, weekly, off */
    digest_frequency: z.enum(['default', 'daily', 'weekly', 'off']).optional(),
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
/** 0.15.4269 (FT-24): one preset per channel; a custom preset carries its own per-type toggles. */
const presetSchema = z
  .object({
    channel: z.enum(['inbox', 'email', 'browser', 'mobile']),
    preset: z.enum(['default', 'focused', 'mentions', 'custom', 'off']),
    types: z.record(z.string().min(1).max(80), z.boolean()).optional(),
  })
  .strict()
  .refine((b) => b.preset !== 'custom' || (b.types !== undefined && Object.keys(b.types).length > 0), {
    message: 'a custom preset needs its per-type toggles',
  });
/** 0.15.4269 (FT-24): the daily due-date summary e-mail choice. */
const dueSummarySchema = z
  .object({
    enabled: z.boolean().optional(),
    hour: z.number().int().min(0).max(23).optional(),
    scope: z.enum(['assigned', 'followed']).optional(),
    timezone: z.string().min(1).max(64).nullable().optional(),
  })
  .strict();
const orgSchema = z
  .object({
    allow_personal: z.boolean().optional(),
    allow_dnd: z.boolean().optional(),
    dedupe_minutes: z.number().int().min(0).max(1440).optional(),
    decision_retention_days: z.number().int().min(1).max(365).optional(),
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
          })
          .strict(),
      )
      .max(20),
    reason: z.string().min(3).max(500),
  })
  .strict();

/** Personal notification choices, snooze, test notice and decisions (contract 0.15.531, migration 0583). The database decides; every door works on the caller's own row. */
export const NOTIFICATION_CHANNELS = ['inbox', 'email', 'browser', 'mobile'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const NOTIFICATION_PRESETS = ['default', 'focused', 'mentions', 'custom', 'off'] as const;
export type NotificationPreset = (typeof NOTIFICATION_PRESETS)[number];
export const DUE_SUMMARY_SCOPES = ['assigned', 'followed'] as const;

@Injectable()
export class NotificationPersonalService {
  constructor(private readonly db: DbService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/precondition_failed/.test(msg)) throw new ProblemException(412, 'precondition_failed', { detail: 'The settings changed since you read them. Reload and try again.' });
      if (/wait 30 seconds/.test(msg)) throw new ProblemException(429, 'rate_limited', { detail: 'Wait 30 seconds between tests.' });
      if (/switched off by the administrator/.test(msg)) throw new ProblemException(403, 'field_read_only', { detail: 'The administrator switched personal notification settings off.' });
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** 0.15.4269 (FT-24): the caller's per-channel presets (Default / Focused / Mentions only / Custom / off). */
  presets(_auth: AuthContext): Promise<Json> {
    void _auth;
    return this.run<Json>(Prisma.sql`SELECT notif_channel_presets() AS r`);
  }

  /** 0.15.4269 (FT-24): applies one preset for one channel; the bundle resolves in the database (migration 4269). */
  savePreset(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth;
    const b = parse(presetSchema, raw);
    const types = b.preset === 'custom' ? JSON.stringify(b.types) : null;
    return this.run<Json>(
      Prisma.sql`SELECT notif_channel_preset_set(${b.channel}::text, ${b.preset}::text, ${types}::jsonb, ${version}::integer) AS r`,
    );
  }

  /** 0.15.4269 (FT-24): the caller's daily due-date summary e-mail choice. */
  dueSummary(_auth: AuthContext): Promise<Json> {
    void _auth;
    return this.run<Json>(Prisma.sql`SELECT due_summary_settings_get() AS r`);
  }

  /** 0.15.4269 (FT-24): saves the daily due-date summary e-mail choice. */
  saveDueSummary(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth;
    const b = parse(dueSummarySchema, raw);
    return this.run<Json>(
      Prisma.sql`SELECT due_summary_settings_set(${b.enabled ?? null}::boolean, ${b.hour ?? null}::integer, ${b.scope ?? null}::text, ${b.timezone ?? null}::text, ${version}::integer) AS r`,
    );
  }

  mine(_auth: AuthContext): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    return this.run<Json>(Prisma.sql`SELECT notif_my_prefs() AS r`);
  }

  async save(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    const b = parse(prefsSchema, raw);
    const types = b.types === undefined ? null : JSON.stringify(b.types);
    const dnd = b.dnd === undefined ? null : JSON.stringify(b.dnd);
    if (b.digest_frequency !== undefined) await this.run<unknown>(Prisma.sql`SELECT notif_my_digest_set(${b.digest_frequency}::text) AS r`);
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
