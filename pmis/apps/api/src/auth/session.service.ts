import { Inject, Injectable } from '@nestjs/common';
import { limit } from '../common/ops-limits';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import type { AuthMethod, SessionRow, UserRow, UserStatus } from './auth.types';
import { ProblemException, problems } from '../common/problem';

export const COOKIE_NAME = 'sham_session';
export const LEGACY_COOKIE_NAME = 'pmis_session';

interface LoadedRow {
  id: string;
  auth_method: AuthMethod;
  csrf_token: string;
  created_at: Date;
  last_activity_at: Date;
  expires_at: Date;
  stepup_at: Date | null;
  two_factor: boolean;
  db_now: Date;
  valid: boolean;
  revoked: boolean;
  user_id: string;
  user_status: UserStatus;
  email: string;
  display_name: string;
  employee_id: string | null;
  phone: string | null;
  locale: string;
  theme: string;
  ui_brand: string | null;
  brand: string;
}

export const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Sessions in user_sessions (ADR 0012 section 4). The cookie holds a random 32-byte token; only its SHA-256 is stored.
 * Idle limit 8 h (sliding), absolute limit 12 h; revoking sets revoked_at, rows are never deleted.
 */
@Injectable()
export class SessionService {
  private readonly blockedCache = new Map<string, { at: number; blocked: boolean }>();

  constructor(
    private readonly db: DbService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private mint(ip: string | null, userAgent: string | undefined): { token: string; csrf: string; ipValue: string | null; ua: string | null } {
    return {
      token: randomBytes(32).toString('base64url'),
      csrf: randomBytes(32).toString('base64url'),
      ipValue: ip && isIP(ip) ? ip : null,
      ua: userAgent ? userAgent.slice(0, 400) : null,
    };
  }

  async create(userId: string, method: AuthMethod, ip: string | null, userAgent: string | undefined): Promise<{ token: string; csrf: string; id: string }> {
    const { token, csrf, ipValue, ua } = this.mint(ip, userAgent);
    // 10860: an expired trial set to block sign-in refuses every new session (local, two-factor, passkey,
    // device code, enrolment, SSO) at this one door; a System Admin is exempt inside the function.
    // Enforce SSO (9633, slice 2): every local session door (password, two-factor, passkey,
    // device code, enrolment) ends here, so a pending sign-in started before enforcement was
    // switched on cannot complete into a session. Same 401 as a wrong password. SSO sessions
    // use createSso and are untouched; System Admins and break-glass are exempt in the function.
    if (method === 'local' && (await this.localBlocked(userId))) throw problems.invalidCredentials();
    const trial = await this.db.tx.$queryRaw<{ b: string }[]>(Prisma.sql`SELECT client_trial_enforcement(${userId}::uuid) AS b`);
    if (trial[0]?.b === 'block_signin') {
      throw new ProblemException(403, 'trial_expired', { detail: 'The trial period has ended. A System Admin can still sign in.' });
    }
    // auth_session_create (migration 0014) checks the account and the recent password check, and sets the 12-hour limit.
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT auth_session_create(${userId}::uuid, ${sha256Hex(token)}, ${method}::"AuthMethod", ${csrf}, ${ipValue}::inet, ${ua})::text AS id`);
    await this.enforceMaxConcurrent(userId, rows[0]!.id);
    return { token, csrf, id: rows[0]!.id };
  }

  /** Enforce SSO: true when this account must use single sign-on and a local password is refused. */
  async localBlocked(userId: string, cached = false): Promise<boolean> {
    // The guard asks on every request, so it may reuse a 5-second answer (enforcement then
    // reaches an open local session within 5 seconds); session creation always asks live.
    const hit = cached ? this.blockedCache.get(userId) : undefined;
    if (hit && Date.now() - hit.at < 5_000) return hit.blocked;
    const rows = await this.db.tx.$queryRaw<{ b: boolean }[]>(Prisma.sql`SELECT sso_local_blocked(${userId}::uuid) AS b`);
    const blocked = rows[0]?.b === true;
    this.blockedCache.set(userId, { at: Date.now(), blocked });
    return blocked;
  }

  /** SSO sign-in (9632): the session after a verified IdP token; the proof is checked by auth_session_create_sso. */
  async createSso(userId: string, ip: string | null, userAgent: string | undefined): Promise<{ token: string; csrf: string; id: string }> {
    const { token, csrf, ipValue, ua } = this.mint(ip, userAgent);
    // auth_session_create_sso (migration 9632) checks the account and the SSO proof recorded in the same minute,
    // and sets the 12-hour limit. The local creator (0014) still refuses the 'm365' method.
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT auth_session_create_sso(${userId}::uuid, ${sha256Hex(token)}, ${csrf}, ${ipValue}::inet, ${ua})::text AS id`);
    await this.enforceMaxConcurrent(userId, rows[0]!.id);
    return { token, csrf, id: rows[0]!.id };
  }

  /** 9632 (card 16): session.max_concurrent from Settings (0 = unlimited). The oldest other live sessions end first. */
  private async enforceMaxConcurrent(userId: string, keepId: string): Promise<void> {
    const max = limit('session.max_concurrent');
    if (!Number.isFinite(max) || max <= 0) return;
    await this.db.tx.$executeRaw(Prisma.sql`
      UPDATE user_sessions SET revoked_at = now(), revoked_by = ${userId}::uuid, revoke_reason = 'session limit'
      WHERE id IN (SELECT id FROM user_sessions
                   WHERE user_id = ${userId}::uuid AND id <> ${keepId}::uuid AND revoked_at IS NULL AND expires_at > now()
                   ORDER BY last_activity_at DESC OFFSET ${Math.max(0, Math.floor(max) - 1)}::int)
        AND revoked_at IS NULL`);
  }

  /** Finds the live session behind a cookie token, with its user. Null when unknown, revoked or past a limit. */
  async load(token: string, onExpired?: (sessionId: string) => void): Promise<{ session: SessionRow; user: UserRow } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const rows = await this.db.client.$queryRaw<LoadedRow[]>(Prisma.sql`
      SELECT s.id::text AS id, s.auth_method::text AS auth_method, s.csrf_token, s.created_at, s.last_activity_at, s.expires_at,
             s.stepup_at, s.two_factor, now() AS db_now,
             (s.revoked_at IS NULL AND s.expires_at > now() AND s.last_activity_at > now() - make_interval(hours => ops_limit('session.idle_hours'))) AS valid,
             (s.revoked_at IS NOT NULL) AS revoked,
             u.id::text AS user_id, u.status::text AS user_status, u.email, u.display_name, u.employee_id, u.phone, u.locale, u.theme,
             u.ui_brand, ui_effective_brand(u.ui_brand) AS brand
      FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${sha256Hex(token)}`);
    const r = rows[0];
    if (r && !r.valid && !r.revoked && onExpired) onExpired(r.id); // migration 0045: security log session_expired (once per session)
    if (!r || !r.valid) return null;
    return {
      session: {
        id: r.id, authMethod: r.auth_method, csrfToken: r.csrf_token, createdAt: r.created_at, lastActivityAt: r.last_activity_at,
        expiresAt: r.expires_at, stepupAt: r.stepup_at, twoFactor: r.two_factor, dbNow: r.db_now,
      },
      user: {
        id: r.user_id, email: r.email, displayName: r.display_name, employeeId: r.employee_id?.trim() || null, phone: r.phone,
        status: r.user_status, locale: r.locale, theme: r.theme, uiBrand: r.ui_brand, brand: r.brand,
      },
    };
  }

  /** The user row for a request that has no session (a personal API token, migration 0890). */
  async loadUser(userId: string): Promise<UserRow | null> {
    const rows = await this.db.client.$queryRaw<{ user_id: string; user_status: UserRow['status']; email: string; display_name: string; employee_id: string | null; phone: string | null;
      locale: string; theme: string; ui_brand: string | null; brand: string }[]>(Prisma.sql`
      SELECT u.id::text AS user_id, u.status::text AS user_status, u.email, u.display_name, u.employee_id, u.phone, u.locale, u.theme, u.ui_brand, ui_effective_brand(u.ui_brand) AS brand
      FROM users u WHERE u.id = ${userId}::uuid AND u.deleted_at IS NULL`);
    const r = rows[0];
    if (!r) return null;
    return { id: r.user_id, email: r.email, displayName: r.display_name, employeeId: r.employee_id?.trim() || null, phone: r.phone, status: r.user_status, locale: r.locale, theme: r.theme, uiBrand: r.ui_brand, brand: r.brand };
  }

  /** Real user activity slides the idle window. Timer polling (X-Sham-Live: 1) never calls this. */
  async touch(id: string, screen?: string | null): Promise<void> {
    if (screen) {
      await this.db.client.$executeRaw`UPDATE user_sessions SET last_activity_at = now(), current_screen = ${screen} WHERE id = ${id}::uuid AND revoked_at IS NULL`;
      return;
    }
    await this.db.client.$executeRaw`UPDATE user_sessions SET last_activity_at = now() WHERE id = ${id}::uuid AND revoked_at IS NULL`;
  }

  async markStepUp(id: string): Promise<Date> {
    const rows = await this.db.tx.$queryRaw<{ stepup_at: Date }[]>`UPDATE user_sessions SET stepup_at = now() WHERE id = ${id}::uuid RETURNING stepup_at`;
    return rows[0]!.stepup_at;
  }

  async revoke(id: string, by: string | null, reason: string): Promise<void> {
    await this.db.tx.$executeRaw`UPDATE user_sessions SET revoked_at = now(), revoked_by = ${by}::uuid, revoke_reason = ${reason}
      WHERE id = ${id}::uuid AND revoked_at IS NULL`;
  }

  /** Ends the user's other sessions (password change). Returns how many ended. */
  async revokeOthers(userId: string, keepId: string, by: string | null, reason: string): Promise<number> {
    return this.db.tx.$executeRaw`UPDATE user_sessions SET revoked_at = now(), revoked_by = ${by}::uuid, revoke_reason = ${reason}
      WHERE user_id = ${userId}::uuid AND id <> ${keepId}::uuid AND revoked_at IS NULL`;
  }

  async revokeAll(userId: string, by: string | null, reason: string): Promise<number> {
    return this.db.tx.$executeRaw`UPDATE user_sessions SET revoked_at = now(), revoked_by = ${by}::uuid, revoke_reason = ${reason}
      WHERE user_id = ${userId}::uuid AND revoked_at IS NULL`;
  }

  csrfOk(session: SessionRow, req: Request): boolean {
    const sent = req.header('x-csrf-token');
    return !!sent && safeEqual(sent, session.csrfToken);
  }

  setCookie(res: Response, token: string): void {
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: 'strict',
      path: '/api',
      maxAge: limit('session.absolute_hours') * 3600 * 1000,
    });
  }

  clearCookie(res: Response): void {
    res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path: '/api' });
    res.clearCookie(LEGACY_COOKIE_NAME, { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path: '/api' });
  }
}
