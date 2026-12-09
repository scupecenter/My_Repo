import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { SecurityLocksService } from '../security/security-locks.service';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const createBody = z.object({
  label: z.string().trim().min(1).max(120),
  region_id: z.number().int().min(1),
  site_ids: z.array(z.string().uuid()).max(500).optional(),
  register_keys: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
  include_tasks: z.boolean().optional(),
  include_documents: z.boolean().optional(),
  expires_at: z.string().datetime({ offset: true }).optional(),
  reason,
}).strict();
const revokeBody = z.object({ reason }).strict();

/** A public portal read is rate-limited per address (a portal link is handed around; a bot must not hammer the snapshot). */
const PUBLIC_LIMIT_PER_IP = 60;
const PUBLIC_WINDOW_MS = 60_000;

/**
 * FT-07 (migration 4257): stakeholder portals. A read-only, account-free portal for a client or stakeholder:
 * a curated view (register counts, open tasks, document slots) over one region or a chosen set of sites, opened by a
 * 32-character token link that expires and can be revoked. The creator needs the sites edit right in the region — a
 * portal shares data the creator can already see. Slice 1 is counts and progress only: no record contents ride the
 * portal (row-level register/task views are the follow-up once a portal actor exists). The table is closed to the app
 * role; every read and write goes through a definer door, like the dashboard share links (0561).
 */
@Injectable()
export class StakeholderPortalsService {
  constructor(private readonly db: DbService, private readonly locks: SecurityLocksService, private readonly limiter: RateLimiter) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    // A public route runs outside a request transaction: there is nothing to roll back to, so the call goes straight to the door.
    if (!this.db.inRequestTx) {
      try {
        const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
        return rows[0]?.r ?? {};
      } catch (e) {
        if (e instanceof ProblemException) throw e;
        const p = mapDbError(e);
        if (!p) throw e;
        throw p;
      }
    }
    await this.db.tx.$executeRaw`SAVEPOINT stakeholder_portal`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT stakeholder_portal`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT stakeholder_portal`;
      throw p;
    }
  }

  /** The caller's portals; a System Admin sees every one. */
  async list(): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT stakeholder_portals_list() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** Creates a portal and returns the token once (the creator copies the link from it). */
  async create(raw: unknown): Promise<Json> {
    const b = parse(createBody, raw);
    // a portal link is a link that is handed on: the admin lock "block public sharing" stops it
    await this.locks.assertSharingAllowed();
    const token = randomBytes(24).toString('base64url'); // 32 characters, URL-safe
    const payload = {
      token,
      label: b.label,
      region_id: b.region_id,
      site_ids: [...new Set(b.site_ids ?? [])],
      register_keys: [...new Set(b.register_keys ?? [])],
      include_tasks: b.include_tasks ?? true,
      include_documents: b.include_documents ?? true,
      expires_at: b.expires_at ?? null,
    };
    const r = await this.door(Prisma.sql`SELECT stakeholder_portal_create(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    return { ...r, path: `/portals/${token}` };
  }

  /** The creator (or a System Admin) revokes a portal; opening it afterwards answers 410. */
  async revoke(id: string, raw: unknown): Promise<Json> {
    const b = parse(revokeBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT stakeholder_portal_revoke(${id}::uuid, ${b.reason}::text) AS r`);
  }

  private async hitPublic(ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`stakeholder-portal:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
  }

  /** Opening a portal link (no session): the envelope; counts the open and audits it. */
  async resolve(token: string, ip: string | null): Promise<Json> {
    await this.hitPublic(ip);
    if (token.length < 20 || token.length > 64 || !/^[\w-]+$/.test(token)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT stakeholder_portal_resolve(${token}::text) AS r`);
  }

  /** The curated view of a portal link (no session): sites, open tasks, documents, register counts. */
  async snapshot(token: string, ip: string | null): Promise<Json> {
    await this.hitPublic(ip);
    if (token.length < 20 || token.length > 64 || !/^[\w-]+$/.test(token)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT stakeholder_portal_snapshot(${token}::text) AS r`);
  }
}
