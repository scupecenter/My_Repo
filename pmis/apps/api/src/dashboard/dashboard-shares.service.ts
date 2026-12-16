import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { SyslogService } from '../auth/syslog.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { limit as opsLimit } from '../common/ops-limits';
import { SecurityLocksService } from '../security/security-locks.service';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const PARAM_KEYS = ['ref_date', 'region_id', 'cluster_code', 'scenario', 'stream', 'view', 'exclude_overrides'] as const;
const createBody = z
  .object({
    label: z.string().trim().max(120).optional(),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
    days: z.number().int().min(1).max(365).optional(),
    reason,
  })
  .strict();
const revokeBody = z.object({ reason }).strict();

/**
 * Dashboard share links (owner decision 2026-11-26 00:51, migration 0561): a durable, revocable link to a read-only
 * dashboard view. The link is an envelope for the dashboard query only; opening it needs a session and the data comes
 * from the normal GET /dashboard of the opener, so role and region visibility are always the opener's own. Every write
 * and every open goes through a definer door that checks the right and audits.
 */
@Injectable()
export class DashboardSharesService {
  constructor(private readonly db: DbService, private readonly locks: SecurityLocksService, private readonly limiter: RateLimiter, private readonly syslog: SyslogService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT dash_share`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT dash_share`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT dash_share`;
      throw p;
    }
  }

  /** The caller's links; a System Admin sees every link (the door scopes by app_actor). */
  async list(): Promise<Json> {
    // 1120: the list is a definer door; the table itself is closed to the app role except by exact token
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT dashboard_share_list() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  async create(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(createBody, raw);
    // a share link is a link that is handed on: the admin lock "block public sharing" (Settings > Security > Lock keys) stops it
    await this.locks.assertSharingAllowed();
    // only the GET /dashboard parameters ride a link; everything is stringified for the URL of the shared view
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.params)) {
      if (!(PARAM_KEYS as readonly string[]).includes(k)) throw problems.validation([{ path: `/params/${k}`, code: 'invalid', message: 'Only the dashboard query parameters can be shared.' }]);
      params[k] = String(v);
    }
    const token = randomBytes(24).toString('base64url'); // 32 characters, URL-safe
    const payload = { token, label: b.label ?? '', params, days: b.days ?? 30 };
    const r = await this.door(Prisma.sql`SELECT dashboard_share_create(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    return { ...r, path: `/dashboard/shared/${token}` };
  }

  async revoke(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(revokeBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT dashboard_share_revoke(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** Opening a link: the envelope (label + query) for the shared view; the data itself is the opener's GET /dashboard. */
  async resolve(auth: AuthContext, token: string, ip: string | null = null): Promise<Json> {
    if (token.length < 20 || token.length > 64 || !/^[\w-]+$/.test(token)) throw problems.notFound();
    await this.limitOpens(auth, token, ip);
    const r = await this.door(Prisma.sql`SELECT dashboard_share_resolve(${token}::text) AS r`);
    // 9511: the door returns the refusal instead of raising, so its audit row is kept; commit the request with the same 410 as before.
    if (r.gone === true) throw new ProblemException(410, 'gone', { detail: 'This link expired or was revoked.', commit: true });
    return r;
  }

  /**
   * Migration 9509 (SEC-SHARE-RESOLVE-RATE-LIMIT): opening a link is limited per client address and per link, before the door runs, so an over-limit open answers 429
   * and writes no audit row. The numbers are in Settings > Security > Limits (dashboard_share.resolve_per_ip_per_min, dashboard_share.resolve_per_token_per_min; 0 = no limit).
   * The link bucket is keyed by a hash of the token, so the token itself is never stored in the limiter table.
   */
  private async limitOpens(auth: AuthContext, token: string, ip: string | null): Promise<void> {
    const perIp = opsLimit('dashboard_share.resolve_per_ip_per_min');
    const perToken = opsLimit('dashboard_share.resolve_per_token_per_min');
    let wait = 0;
    if (perIp > 0 && ip) wait = await this.limiter.hit(`dash_share_ip:${ip}`, perIp);
    if (wait === 0 && perToken > 0) wait = await this.limiter.hit(`dash_share_tok:${createHash('sha256').update(token).digest('hex').slice(0, 32)}`, perToken);
    if (wait > 0) {
      await this.syslog.write('warn', 'dashboard_share_rate_limited', { per_ip: perIp, per_token: perToken }, auth.user.id);
      throw new ProblemException(429, 'rate_limited', { detail: 'Too many share links were opened in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
    }
  }
}
