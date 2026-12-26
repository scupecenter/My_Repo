import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { ReportSnapshotPort } from '../common/report-snapshot.port';
import { DbService } from '../db/db.service';
import { SecurityLocksService } from '../security/security-locks.service';
import { DashboardService } from './dashboard.service';
import { scrubShareSnapshotObject } from './share-snapshot';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const PARAM_KEYS = ['ref_date', 'region_id', 'cluster_code', 'scenario', 'stream', 'view', 'exclude_overrides'] as const;
const targetKind = z.enum(['dashboard', 'report', 'report_pack', 'board_pack']);
const createBody = z
  .object({
    label: z.string().trim().max(120).optional(),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    days: z.number().int().min(1).max(365).optional(),
    reason,
    is_public: z.boolean().optional(),
    target_kind: targetKind.optional(),
    target_id: z.string().trim().min(1).max(80).optional(),
    project_id: z.string().uuid().optional(),
    passcode: z.string().min(4).max(128).optional(),
    sensitive: z.boolean().optional(),
    max_views: z.number().int().min(1).max(100000).optional(),
    rate_limit_per_min: z.number().int().min(1).max(600).optional(),
    allow_contacts: z.boolean().optional(),
    allow_prices: z.boolean().optional(),
    audience: z.enum(['internal', 'customer', 'regulator']).optional(),
    external_party_id: z.string().uuid().optional(),
    report_params: z
      .object({
        region_id: z.number().int().min(1).max(99).optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        company_id: z.string().uuid().optional(),
        group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const revokeBody = z.object({ reason }).strict();
const settingsBody = z
  .object({
    public_enabled: z.boolean(),
    allowed_targets: z.array(targetKind).max(4),
    max_ttl_days: z.number().int().min(1).max(365),
    kill_switch: z.boolean(),
    allow_contacts: z.boolean(),
    allow_prices: z.boolean(),
    passcode_required_sensitive: z.boolean(),
    rate_limit_per_min: z.number().int().min(1).max(600),
    expiry_warning_days: z.number().int().min(0).max(30),
    customer_portal_enabled: z.boolean().optional(),
    regulator_portal_enabled: z.boolean().optional(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();
const killBody = z.object({ on: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();

const shareTokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Passcode storage: scrypt with a per-link salt, `scrypt$<salt b64>$<digest b64>`; never the passcode itself. */
function hashSharePasscode(passcode: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${scryptSync(passcode, salt, 32).toString('base64')}`;
}
function verifySharePasscode(passcode: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const expected = Buffer.from(parts[2]!, 'base64');
    const actual = scryptSync(passcode, Buffer.from(parts[1]!, 'base64'), expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Partially masked IP for audit: IPv4 keeps three octets, IPv6 keeps two groups. */
function maskShareIp(ip: string | undefined): string {
  const v = (ip ?? '').replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v)) return v.replace(/\.\d+$/, '.0');
  if (v.includes(':')) return `${v.split(':').slice(0, 2).join(':')}::`;
  return 'unknown';
}

const SENSITIVE_REPORTS = new Set(['invoices_overview', 'advances_overview', 'board_pack', 'contractor_ranking']);

/**
 * The one share-link engine (0561/1120, expanded by 999686 / Master item 179).
 * Internal links are envelopes opened with a session (the opener sees their own
 * data). Public links are OFF by default and serve only a stored, scrubbed,
 * read-only snapshot: no edit, search, internal navigation or AI/Ask, and an
 * interactive contractor uses the External Portal instead. Tokens are 256-bit
 * random values; only the SHA-256 hash is stored or audited, and the token
 * never appears in a log line (redactPathForLog masks the share paths).
 */
@Injectable()
export class DashboardSharesService {
  constructor(
    private readonly db: DbService,
    private readonly locks: SecurityLocksService,
    private readonly dashboard: DashboardService,
    private readonly reports: ReportSnapshotPort,
  ) {}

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
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT dashboard_share_list() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  async settings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT share_links_settings_json() AS r`);
  }

  async saveSettings(ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const { reason: r, ...cfg } = parse(settingsBody, raw);
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    return this.door(
      Prisma.sql`SELECT admin_save_share_links(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS r`,
    );
  }

  async killSwitch(raw: unknown): Promise<Json> {
    const b = parse(killBody, raw);
    return this.door(Prisma.sql`SELECT share_link_kill_switch(${b.on}::boolean, ${b.reason}::text) AS r`);
  }

  async create(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(createBody, raw);
    const kind = b.target_kind ?? 'dashboard';
    const audience = b.audience ?? 'internal';
    const isPortal = audience !== 'internal';
    const isPublic = b.is_public === true || isPortal;
    // a share link is a link that is handed on: the admin lock "block public sharing" stops it
    await this.locks.assertSharingAllowed();
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.params ?? {})) {
      if (!(PARAM_KEYS as readonly string[]).includes(k))
        throw problems.validation([{ path: `/params/${k}`, code: 'invalid', message: 'Only the dashboard query parameters can be shared.' }]);
      params[k] = String(v);
    }
    if (kind === 'dashboard' && b.params === undefined && !isPublic)
      throw problems.validation([{ path: '/params', code: 'required', message: 'The dashboard query parameters are required.' }]);

    const cfg = isPublic ? await this.settings() : null;
    const allowContacts = !isPortal && b.allow_contacts === true && cfg?.allow_contacts === true;
    const allowPrices = !isPortal && b.allow_prices === true && cfg?.allow_prices === true;
    const sensitive =
      isPortal || b.sensitive === true || allowPrices || (kind === 'board_pack') || (kind === 'report' && SENSITIVE_REPORTS.has(b.target_id ?? ''));

    if (isPublic) {
      // Refuse before taking any snapshot: a disabled/killed public surface or a
      // disallowed target answers 403 (the door re-checks authoritatively), and no
      // snapshot query runs for a link that cannot be created.
      if (cfg?.kill_switch === true || cfg?.public_enabled !== true)
        throw problems.forbidden('action_forbidden', 'Public share links are switched off (Settings > Dashboard > Share links).');
      const allowed = Array.isArray(cfg?.allowed_targets) ? (cfg.allowed_targets as unknown[]) : [];
      if (!allowed.includes(kind))
        throw problems.forbidden('action_forbidden', 'This target kind is not allowed for public share links by an admin.');
      if (isPortal) {
        if (cfg?.[`${audience}_portal_enabled`] !== true)
          throw problems.forbidden('action_forbidden', `The ${audience} portal is switched off (Settings > Dashboard > Share links).`);
        if (!b.project_id || !b.external_party_id)
          throw problems.validation([{ path: '/project_id', code: 'required', message: 'A portal link binds one project and one external party.' }]);
        if (!b.passcode)
          throw problems.validation([{ path: '/passcode', code: 'required', message: 'A portal link requires a passcode.' }]);
        if (kind !== 'dashboard')
          throw problems.validation([{ path: '/target_kind', code: 'invalid', message: 'A portal link serves its bound project snapshot (target_kind dashboard).' }]);
      }
      if (sensitive && cfg?.passcode_required_sensitive !== false && !b.passcode)
        throw problems.validation([{ path: '/passcode', code: 'required', message: 'A sensitive public target requires a passcode.' }]);
    }

    let snapshot: Record<string, unknown> | null = null;
    let snapshotAsOf: string | null = null;
    if (isPublic) {
      // The snapshot is taken NOW under the creator's own grants; the public
      // door later serves only this scrubbed copy, never a live query.
      let rawSnapshot: unknown;
      if (isPortal) {
        // Item 24: a portal link serves ONLY its bound project/party summary,
        // never a portfolio dashboard/report snapshot (scope by construction).
        rawSnapshot = await this.door(
          Prisma.sql`SELECT dashboard_share_portal_snapshot(${b.project_id}::uuid, ${b.external_party_id}::uuid, ${audience}::text) AS r`,
        );
      } else if (kind === 'dashboard') {
        rawSnapshot = await this.dashboard.get(auth, params);
      } else if (kind === 'report' || kind === 'board_pack') {
        const key = kind === 'board_pack' ? 'board_pack' : (b.target_id ?? '');
        if (!(await this.reports.resolveReportDef(key))) throw problems.notFound();
        rawSnapshot = await this.reports.run(auth, key, b.report_params ?? {});
      } else {
        if (!b.target_id) throw problems.notFound();
        rawSnapshot = await this.reports.runPack(auth, b.target_id);
      }
      snapshot = scrubShareSnapshotObject(rawSnapshot, { allowContacts, allowPrices });
      snapshotAsOf = new Date().toISOString();
    }

    const token = randomBytes(32).toString('base64url'); // 256-bit, URL-safe; only its hash is stored
    const payload = {
      token_hash: shareTokenHash(token),
      label: b.label ?? '',
      params,
      days: b.days ?? 30,
      is_public: isPublic,
      target_kind: kind,
      target_id: kind === 'board_pack' ? 'board_pack' : (b.target_id ?? null),
      project_id: b.project_id ?? null,
      snapshot,
      snapshot_as_of: snapshotAsOf,
      passcode_hash: b.passcode ? hashSharePasscode(b.passcode) : null,
      sensitive,
      max_views: b.max_views ?? null,
      rate_limit_per_min: b.rate_limit_per_min ?? null,
      allow_contacts: allowContacts,
      allow_prices: allowPrices,
      audience,
      external_party_id: isPortal ? (b.external_party_id ?? null) : null,
    };
    const r = await this.door(
      Prisma.sql`SELECT dashboard_share_create(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`,
    );
    return { ...r, token, path: isPublic ? `/api/v1/public/share/${token}` : `/dashboard/shared/${token}` };
  }

  async revoke(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(revokeBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT dashboard_share_revoke(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** Opening an internal link: the envelope; the data itself is the opener's GET /dashboard. */
  async resolve(auth: AuthContext, token: string): Promise<Json> {
    if (token.length < 20 || token.length > 64 || !/^[\w-]+$/.test(token)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT dashboard_share_resolve(${shareTokenHash(token)}::text) AS r`);
  }

  private async publicCheck(
    token: string,
    meta: { ip?: string; userAgent?: string },
    expect: Json | null,
    countView: boolean,
  ): Promise<Json> {
    if (token.length < 20 || token.length > 64 || !/^[\w-]+$/.test(token)) return { status: 'not_found' };
    const ipHash = createHash('sha256').update(meta.ip ?? 'unknown').digest('hex');
    // No savepoint rollback here: a refusal audit and the rate window must commit.
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
        Prisma.sql`SELECT share_link_public_check(${shareTokenHash(token)}::text, ${maskShareIp(meta.ip)}::text,
          ${ipHash}::text, ${(meta.userAgent ?? '').slice(0, 200)}::text,
          ${expect ? JSON.stringify(expect) : null}::jsonb, ${countView}::boolean) AS r`,
      );
      return rows[0]?.r ?? { status: 'not_found' };
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /**
   * Public open (no session). Returns the door status plus, on success, the
   * scrubbed snapshot. Expired/revoked/exhausted answer gone (410), the kill
   * switch or a disabled public surface answers forbidden (403), a guessed or
   * swapped target answers not_found (404), and the rate limit answers 429.
   */
  async publicOpen(
    token: string,
    meta: { ip?: string; userAgent?: string },
    expect: Json | null,
    passcode: string | undefined,
  ): Promise<Json> {
    const peek = await this.publicCheck(token, meta, expect, false);
    if (peek.status !== 'ok') return peek;
    const peekPortal = peek.audience === 'customer' || peek.audience === 'regulator';
    // A portal link always requires its passcode, even if a stored row somehow lost the hash.
    if ((peek.has_passcode === true || peekPortal) && !verifySharePasscode(passcode ?? '', peek.passcode_hash as string)) {
      return { status: 'passcode_required', label: peek.label, target_kind: peek.target_kind, expires_at: peek.expires_at };
    }
    const opened = await this.publicCheck(token, meta, expect, true);
    if (opened.status !== 'ok') return opened;
    const { passcode_hash: _ph, ...rest } = opened;
    // Defense in depth: a portal audience never serves prices/contacts, whatever
    // allow_* a stored row claims; the scrub and the returned flags are forced.
    const isPortal = opened.audience === 'customer' || opened.audience === 'regulator';
    const allowContacts = !isPortal && opened.allow_contacts === true;
    const allowPrices = !isPortal && opened.allow_prices === true;
    return {
      ...rest,
      allow_contacts: allowContacts,
      allow_prices: allowPrices,
      snapshot: scrubShareSnapshotObject(opened.snapshot, { allowContacts, allowPrices }),
    };
  }
}
