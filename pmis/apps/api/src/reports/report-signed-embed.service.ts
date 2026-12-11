import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { SecurityLocksService } from '../security/security-locks.service';
import { hashEmbedPassword } from './report-signed-embed.password';

/**
 * C1-17 (migration 10324): view limit + optional password on signed embeds.
 * The database owns the embeds (report_embed_* doors), the atomic view
 * counter, the lockout and the settings key; this service only shapes the
 * calls, generates tokens, hashes passwords and asserts the share lock.
 * The public link is REFUSED (ADR 0016 §7): everything here is the SIGNED
 * EMBED only — opening it needs no session and returns the frozen
 * snapshot, never live data.
 */

export const DEFAULT_SIGNED_EMBED_SETTINGS = {
  max_views_cap: 1000,
  min_password_length: 8,
  max_failed_attempts: 5,
  lock_minutes: 30,
  rate_per_minute: 30,
  notify_at_pct: 80,
};
export type SignedEmbedSettings = typeof DEFAULT_SIGNED_EMBED_SETTINGS;

const reason = z.string().trim().min(3).max(1000);
const idParam = z.string().regex(/^[0-9a-f-]{36}$/i);
const tokenParam = z.string().min(20).max(64).regex(/^[\w-]+$/);
const settingsBody = z.object({
  max_views_cap: z.number().int().min(1).max(10000),
  min_password_length: z.number().int().min(4).max(64),
  max_failed_attempts: z.number().int().min(1).max(10000),
  lock_minutes: z.number().int().min(1).max(10000),
  rate_per_minute: z.number().int().min(1).max(10000),
  notify_at_pct: z.number().int().min(1).max(99),
  reason,
}).strict();
const createBody = z.object({
  report_key: z.string().trim().min(1).max(120),
  label: z.string().trim().max(120).optional(),
  snapshot: z.record(z.unknown()),
  days: z.number().int().min(1).max(365),
  max_views: z.number().int().min(1).max(1000).nullish(),
  password: z.string().min(4).max(128).nullish(),
  reason,
}).strict();
const passwordBody = z.object({ password: z.string().min(4).max(128), reason }).strict();
const limitBody = z.object({ max_views: z.number().int().min(1).max(1000).nullish(), reason }).strict();
const reasonBody = z.object({ reason }).strict();
const openBody = z.object({ password: z.string().max(128).nullish() }).strict();

@Injectable()
export class ReportSignedEmbedService {
  constructor(private readonly db: DbService, private readonly locks: SecurityLocksService) {}

  private async settings(): Promise<SignedEmbedSettings> {
    const rows = await this.db.tx.$queryRaw<{ j: SignedEmbedSettings }[]>(Prisma.sql`SELECT report_signed_embed_cfg() AS j`);
    return { ...DEFAULT_SIGNED_EMBED_SETTINGS, ...(rows[0]?.j ?? {}) };
  }

  /** GET /reports/signed-embeds/settings: the limits, with the version for If-Match. */
  async getSettings() {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_signed_embed_state() AS j`))[0]!.j;
  }

  /** PUT /reports/signed-embeds/settings (If-Match): System Admin only — the database checks the right, the reason and the version. */
  async setSettings(ifMatch: string | undefined, raw: unknown) {
    const b = parse(settingsBody, raw);
    const { reason: r, ...cfg } = b;
    const version = parseIfMatch(ifMatch);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_set_report_signed_embed(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS j`))[0]!.j;
  }

  /** GET /reports/signed-embeds: the caller's embeds, with the live counter and the password flag (never the hash). */
  async list() {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_embed_list() AS j`))[0]!.j;
  }

  /**
   * POST /reports/signed-embeds: create an embed for a frozen snapshot.
   * reports.share (or a System Admin); the share lock ("block public
   * sharing") is asserted first, as for dashboard shares. The token is 24
   * random bytes, base64url (32 characters). A password is hashed here and
   * stored through the set-password door, so plaintext never reaches the
   * database; the old password is invalidated immediately on rotation
   * because the row holds one hash only.
   */
  async create(raw: unknown) {
    const b = parse(createBody, raw);
    const settings = await this.settings();
    if (b.password !== null && b.password !== undefined && b.password.length < settings.min_password_length) {
      throw problems.validation([{ path: '/password', code: 'invalid', message: `The password is at least ${settings.min_password_length} characters.` }]);
    }
    await this.locks.assertSharingAllowed();
    const token = randomBytes(24).toString('base64url');
    const created = (await this.db.tx.$queryRaw<{ j: { id: string; has_password: boolean } }[]>(Prisma.sql`
      SELECT report_embed_create(${token}::text, ${b.report_key}::text, ${b.label ?? ''}::text,
        ${JSON.stringify(b.snapshot)}::jsonb, ${b.days}::int, ${b.max_views ?? null}::int, ${b.reason}::text) AS j`))[0]!.j;
    if (b.password !== null && b.password !== undefined) {
      const { hash, salt } = hashEmbedPassword(b.password);
      await this.db.tx.$queryRaw(Prisma.sql`
        SELECT report_embed_set_password(${created.id}::uuid, ${hash}::text, ${salt}::text, ${b.reason}::text)`);
      return { ...created, has_password: true };
    }
    return created;
  }

  private checkId(id: string) {
    if (!idParam.safeParse(id).success) throw problems.notFound();
  }

  /** POST /reports/signed-embeds/:id/password: set (or rotate) the password. Creator or System Admin. */
  async setPassword(id: string, raw: unknown) {
    this.checkId(id);
    const b = parse(passwordBody, raw);
    const settings = await this.settings();
    if (b.password.length < settings.min_password_length) {
      throw problems.validation([{ path: '/password', code: 'invalid', message: `The password is at least ${settings.min_password_length} characters.` }]);
    }
    const { hash, salt } = hashEmbedPassword(b.password);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_embed_set_password(${id}::uuid, ${hash}::text, ${salt}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** DELETE /reports/signed-embeds/:id/password: remove the password (the embed opens without one again). */
  async removePassword(id: string, raw: unknown) {
    this.checkId(id);
    const b = parse(reasonBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_embed_remove_password(${id}::uuid, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** PUT /reports/signed-embeds/:id/limit: set (or clear, with null) the view limit. At most the configured cap, never below the opens already counted. */
  async setLimit(id: string, raw: unknown) {
    this.checkId(id);
    const b = parse(limitBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_embed_set_limit(${id}::uuid, ${b.max_views ?? null}::int, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** POST /reports/signed-embeds/:id/revoke: revoke an embed. Creator or System Admin. Afterwards it answers "not found". */
  async revoke(id: string, raw: unknown) {
    this.checkId(id);
    const b = parse(reasonBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_embed_revoke(${id}::uuid, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** GET /public/reports/:token: the public page envelope (label + whether a password is set). Counts no open and returns no snapshot. */
  async meta(token: string) {
    if (!tokenParam.safeParse(token).success) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_embed_meta(${token}::text) AS j`))[0]!.j;
  }

  /**
   * POST /public/reports/:token/open: open an embed without a session.
   * The address is hashed (never stored raw) for the 30/minute rate limit.
   * When a password is set, it is hashed here with the stored salt and the
   * hash — never the password — goes to the resolve door. A wrong password
   * answers 401 with the attempts left; a locked embed answers 403 with the
   * lock expiry; a revoked, expired or limit-reached embed answers 410.
   */
  async open(token: string, ip: string | undefined, raw: unknown) {
    if (!tokenParam.safeParse(token).success) throw problems.notFound();
    const b = parse(openBody, raw);
    const ipHash = createHash('sha256').update(ip ?? 'unknown').digest('hex');
    let hash: string | null = null;
    if (b.password !== null && b.password !== undefined) {
      const saltRow = (await this.db.tx.$queryRaw<{ j: { has_password: boolean; salt: string | null } }[]>(Prisma.sql`
        SELECT report_embed_password_salt(${token}::text) AS j`))[0]!.j;
      if (saltRow.has_password && saltRow.salt) {
        hash = scryptSync(b.password, saltRow.salt, 64).toString('hex');
      }
    }
    const resolved = (await this.db.tx.$queryRaw<{ j: {
      ok: boolean; reason?: string; attempts_left?: number; locked_until?: string | null;
    } }[]>(Prisma.sql`
      SELECT report_embed_resolve(${token}::text, ${hash}::text, ${ipHash}::text) AS j`))[0]!.j;
    if (!resolved.ok) {
      if (resolved.reason === 'password_required' || resolved.reason === 'wrong_password') {
        throw new ProblemException(401, 'unauthenticated', { reason: resolved.reason, attempts_left: resolved.attempts_left ?? null });
      }
      if (resolved.reason === 'locked') {
        throw new ProblemException(403, 'action_forbidden', { reason: 'locked', locked_until: resolved.locked_until ?? null });
      }
      throw new ProblemException(401, 'unauthenticated', { reason: resolved.reason ?? 'unknown' });
    }
    return resolved;
  }
}
