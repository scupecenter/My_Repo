import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import type { Request } from 'express';
import { AccessService } from '../access/access.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { SecurityLocksService } from '../security/security-locks.service';
import { hashEmbedPassword, verifyEmbedPassword } from './report-embed.password';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const rowScopeBody = z
  .object({
    region_id: z.number().int().min(1).max(99).optional(),
    portfolio_key: z.string().trim().min(1).max(120).optional(),
    project_key: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
const createBody = z
  .object({
    report_view_id: z.string().uuid(),
    label: z.string().trim().max(120).optional(),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    row_scope: rowScopeBody.optional(),
    days: z.number().int().min(1).max(365).optional(),
    max_views: z.number().int().min(1).max(100000).nullable().optional(),
    password: z.string().min(8).max(128).optional(),
    reason,
  })
  .strict();
const revokeBody = z.object({ reason }).strict();
const passwordBody = z.object({ password: z.string().min(8).max(128), reason }).strict();
const limitBody = z.object({ max_views: z.number().int().min(1).max(100000).nullable(), reason }).strict();

/** The 64-hex-character hash of the opener's network address, for the open log. The address itself is never stored. */
export function hashAddress(address: string | undefined): string {
  return createHash('sha256').update(address ?? 'unknown').digest('hex');
}

/**
 * Signed embeds for the executive portal (H-16, P1-12; migration 10144). The rule-3 replacement for the refused
 * public link: no report is ever reachable without a session, and no embed is ever a bare URL.
 *
 * An embed is a signed, revocable, expiring envelope for one saved-view report. The public token is
 * `<handle>.<signature>`; the signature is HMAC-SHA256 of the handle under a per-embed secret the server
 * never returns, so a tampered token fails verification. The row scope (region / portfolio / project) lives
 * server-side in the row, never in the URL. Opening needs a session: the envelope is resolved, the signature is
 * verified, the viewer's own reports.view grant and regions are re-checked, and the row scope is intersected with
 * them — the portal then replays the export as the viewer, so the viewer only ever sees their own data.
 * Every create / revoke / first open is audited; every open is a row of the detailed open log.
 */
@Injectable()
export class ReportEmbedsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly locks: SecurityLocksService,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT report_embed`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_embed`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT report_embed`;
      throw p;
    }
  }

  /** The caller's embeds; a System Admin sees every embed (the token and the secret are never listed). */
  async list(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT report_embed_list() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** Creates an embed. The token is shown once only, with the path; it is never listed afterwards. */
  async create(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(createBody, raw);
    // an embed hands data on: the admin lock "block public sharing" stops it, like a dashboard share link
    await this.locks.assertSharingAllowed();
    await this.access.requireRegions('reports', 'view');
    const handle = randomBytes(16).toString('hex');
    const secret = randomBytes(32).toString('hex');
    const days = b.days ?? 90;
    // the signature binds the public handle only: the expiry lives server-side in the row (the database stamps
    // it), so signing a client-computed expiry would never verify. Expiry, revoke and the view cap are enforced
    // from the row on every open.
    const sig = createHmac('sha256', Buffer.from(secret, 'hex')).update(handle).digest('hex');
    const token = `${handle}.${sig}`;
    const payload = {
      report_view_id: b.report_view_id,
      label: b.label ?? '',
      params: b.params ?? {},
      row_scope: b.row_scope ?? {},
      days,
      max_views: b.max_views ?? null,
      token,
      secret,
      ...(b.password ? (() => { const h = hashEmbedPassword(b.password); return { password_hash: h.hash, password_salt: h.salt }; })() : {}),
    };
    const r = await this.door(Prisma.sql`SELECT report_embed_create(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    return { ...r, path: `/embed/reports/${token}` };
  }

  /** Set/rotate the optional password (creator or System Admin; rotation invalidates the old one at once). */
  async setPassword(id: string, raw: unknown): Promise<Json> {
    const b = parse(passwordBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const h = hashEmbedPassword(b.password);
    return this.door(Prisma.sql`SELECT report_embed_set_password(${id}::uuid, ${h.hash}::text, ${h.salt}::text, ${b.reason}::text) AS r`);
  }

  async removePassword(id: string, raw: unknown): Promise<Json> {
    const b = parse(revokeBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT report_embed_remove_password(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** Set/clear the view limit (never below the opens already counted). */
  async setLimit(id: string, raw: unknown): Promise<Json> {
    const b = parse(limitBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT report_embed_set_limit(${id}::uuid, ${b.max_views}::int, ${b.reason}::text) AS r`);
  }

  async revoke(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(revokeBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT report_embed_revoke(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /**
   * Opens an embed: resolves the envelope, verifies the signature against the stored expiry, re-checks the
   * viewer's own grants, intersects the row scope with the viewer's regions, counts the open. The envelope
   * carries the report the portal replays as the viewer; the data itself never rides the embed.
   */
  async resolve(auth: AuthContext, token: string, req: Request): Promise<Json> {
    if (token.length < 40 || token.length > 200 || !/^[0-9a-f]+\.[0-9a-f]{64}$/.test(token)) throw problems.notFound();
    const regions = await this.access.requireRegions('reports', 'view');
    const env = await this.door(Prisma.sql`SELECT report_embed_resolve(${token}::text) AS r`);
    const secret = String(env.secret ?? '');
    const [handle = '', sig = ''] = token.split('.');
    const expect = createHmac('sha256', Buffer.from(secret, 'hex')).update(handle).digest('hex');
    if (!secret || sig !== expect) throw problems.notFound();
    if (env.has_password) {
      const supplied = String(req.headers['x-embed-password'] ?? '');
      const ok = supplied.length > 0 && verifyEmbedPassword(supplied, String(env.password_hash ?? ''), String(env.password_salt ?? ''));
      await this.door(Prisma.sql`SELECT report_embed_password_attempt(${String(env.id)}::uuid, ${ok}::boolean) AS r`);
      if (!ok) throw problems.notFound();
    }
    const scope = (env.row_scope ?? {}) as Record<string, unknown>;
    if (typeof scope.region_id === 'number' && regions !== null && !regions.includes(scope.region_id)) {
      throw problems.notFound();
    }
    const effectiveScope: Record<string, unknown> = { ...scope };
    if (regions !== null) effectiveScope.viewer_regions = regions;
    const addrHash = hashAddress(req.ip ?? req.socket?.remoteAddress);
    const opened = await this.door(
      Prisma.sql`SELECT report_embed_open(${String(env.id)}::uuid, ${addrHash}::text, ${String(req.headers['user-agent'] ?? '').slice(0, 500)}::text) AS r`,
    );
    return {
      id: env.id,
      report_view_id: env.report_view_id,
      label: env.label,
      params: env.params,
      row_scope: effectiveScope,
      expires_at: env.expires_at,
      max_views: env.max_views,
      view_count: (opened as { view_count?: number }).view_count ?? env.view_count,
    };
  }
}
