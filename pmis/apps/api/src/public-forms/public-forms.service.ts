import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { SyslogService } from '../auth/syslog.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';

/**
 * I-5 (migration 4243): public intake forms. The public side (no session) is two calls: read a form by its token, submit to it. Both are limited per address
 * (the number is in Settings > Registers > Public forms), both answer "no such form" while the switch is off, and a hidden trap field (honeypot) makes a bot's
 * submission look accepted without storing it. The admin side is the settings door (switch, limits), the forms and the review of what came in.
 */
const READ_LIMIT_PER_MIN = 60;
const HOUR_MS = 3_600_000;

const reason = z.string().trim().min(3).max(1000);
const codes = z.array(z.string().regex(/^[a-z][a-z0-9_]{0,40}$/)).min(1).max(60);
const configBody = z.object({
  enabled: z.boolean(), honeypot: z.boolean(),
  per_form_per_hour: z.number().int().min(1).max(1000), per_ip_per_hour: z.number().int().min(1).max(1000),
  max_pending: z.number().int().min(1).max(10000), max_value_chars: z.number().int().min(20).max(2000),
  reason,
}).strict();
const formBody = z.object({
  register_key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), name: z.string().trim().min(1).max(120), fields: codes, required: z.array(z.string()).max(60),
  site_id: z.string().uuid(), enabled: z.boolean().default(true), expires_at: z.string().datetime({ offset: true }).nullable().default(null),
  max_submissions: z.number().int().min(1).max(100000).nullable().default(null), reason,
}).strict();
const formUpdate = formBody.omit({ register_key: true });
const reviewBody = z.object({ action: z.enum(['accept', 'reject']), note: z.string().trim().max(500).optional(), reason }).strict();
/** The public body: the values of the form's fields (one flat value each, short) and the trap field. The database checks the rest against the form. */
const submitBody = z.object({
  data: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()])).refine((o) => Object.keys(o).length <= 60, 'Too many fields.'),
  website: z.string().max(200).optional(),
}).strict();

export interface PublicFormsConfigDto {
  enabled: boolean; honeypot: boolean; per_form_per_hour: number; per_ip_per_hour: number; max_pending: number; max_value_chars: number;
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

@Injectable()
export class PublicFormsService {
  constructor(private readonly db: DbService, private readonly limiter: RateLimiter, private readonly stepUp: StepUpService, private readonly syslog: SyslogService) {}

  private async q<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  // ---- public side (no session) ----
  async publicRead(token: string, ip: string | null): Promise<unknown> {
    const wait = await this.limiter.hit(`public-form-read:ip:${ip ?? 'unknown'}`, READ_LIMIT_PER_MIN);
    if (wait) throw problems.rateLimited(wait);
    if (!/^[0-9a-f]{32}$/.test(token)) throw problems.notFound('There is no such form.');
    return this.q(Prisma.sql`SELECT public_form_json(${token}::text) AS r`);
  }

  /** The public flags (enabled, honeypot, per-IP limit) are read under the signed public_form job: the database refuses the read outside it (door rule). */
  private async publicConfig(): Promise<{ enabled: boolean; honeypot: boolean; per_ip_per_hour: number }> {
    const rows = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('public_form'));
      return tx.$queryRaw<{ r: { enabled: boolean; honeypot: boolean; per_ip_per_hour: number } }[]>(Prisma.sql`SELECT public_forms_config_public() AS r`);
    });
    return rows[0]!.r;
  }

  async publicSubmit(token: string, ip: string | null, raw: unknown): Promise<{ id: string; status: string }> {
    const cfg = await this.publicConfig();
    if (!cfg.enabled || !/^[0-9a-f]{32}$/.test(token)) throw problems.notFound('There is no such form.');
    const wait = await this.limiter.hit(`public-form-submit:ip:${ip ?? 'unknown'}`, cfg.per_ip_per_hour, HOUR_MS);
    if (wait) throw problems.rateLimited(wait);
    const b = parse(submitBody, raw);
    if (cfg.honeypot && b.website && b.website.trim() !== '') {
      // a bot filled the hidden field: answer like a success, store nothing, leave a trace in the system log
      await this.syslog.write('warn', 'public_form_honeypot', { ip });
      return { id: randomUUID(), status: 'pending' };
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b.data)) if (v !== null && !(typeof v === 'string' && v.trim() === '')) clean[k] = typeof v === 'string' ? v.trim() : v;
    const r = await this.q<{ id: string; status: string }>(Prisma.sql`SELECT public_form_submit(${token}::text, ${JSON.stringify(clean)}::jsonb) AS r`);
    await this.syslog.write('info', 'public_form_submitted', { ip, submission: r.id });
    return r;
  }

  // ---- settings door ----
  config(): Promise<PublicFormsConfigDto> { return this.q(Prisma.sql`SELECT public_forms_config_state() AS r`); }

  async setConfig(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PublicFormsConfigDto> {
    const b = parse(configBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.q(Prisma.sql`SELECT admin_set_public_forms_config(${b.enabled}::boolean, ${b.honeypot}::boolean, ${b.per_form_per_hour}::int, ${b.per_ip_per_hour}::int,
      ${b.max_pending}::int, ${b.max_value_chars}::int, ${b.reason}::text, ${etag}::int) AS r`);
  }

  // ---- forms ----
  list(): Promise<unknown[]> { return this.q(Prisma.sql`SELECT public_forms_list() AS r`); }

  async create(auth: AuthContext, raw: unknown): Promise<unknown> {
    const b = parse(formBody, raw);
    await this.stepUp.require(auth);
    return this.q(Prisma.sql`SELECT public_form_create(${b.register_key}::text, ${b.name}::text, ${JSON.stringify(b.fields)}::jsonb, ${JSON.stringify(b.required)}::jsonb,
      ${b.site_id}::uuid, ${b.expires_at}::timestamptz, ${b.max_submissions}::int, ${b.reason}::text) AS r`);
  }

  async update(auth: AuthContext, id: string, raw: unknown): Promise<unknown> {
    const u = parse(z.string().uuid(), id);
    const b = parse(formUpdate, raw);
    await this.stepUp.require(auth);
    return this.q(Prisma.sql`SELECT public_form_update(${u}::uuid, ${b.name}::text, ${JSON.stringify(b.fields)}::jsonb, ${JSON.stringify(b.required)}::jsonb,
      ${b.site_id}::uuid, ${b.enabled}::boolean, ${b.expires_at}::timestamptz, ${b.max_submissions}::int, ${b.reason}::text) AS r`);
  }

  // ---- review ----
  submissions(query: Record<string, unknown>): Promise<unknown[]> {
    const st = parse(z.enum(['pending', 'accepted', 'rejected']).optional(), query.status);
    return this.q(Prisma.sql`SELECT public_form_submissions_list(${st ?? null}::text, 100) AS r`);
  }

  async review(id: string, raw: unknown): Promise<unknown> {
    const u = parse(z.string().uuid(), id);
    const b = parse(reviewBody, raw);
    return this.q(Prisma.sql`SELECT public_form_review(${u}::uuid, ${b.action}::text, ${b.note ?? null}::text, ${b.reason}::text) AS r`);
  }
}
