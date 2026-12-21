import { Inject, Injectable } from '@nestjs/common';
import { limit } from '../common/ops-limits';
import { Prisma } from '../generated/prisma/client';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { ProblemException } from '../common/problem';
import type { AuthMethod, SessionRow, UserRow, UserStatus } from './auth.types';
import { ProblemException } from '../common/problem';

export const COOKIE_NAME = 'sham_session';
export const LEGACY_COOKIE_NAME = 'pmis_session';
export const SESSION_DEVICE_COOKIE = 'sham_session_device';
export const LEGACY_DEVICE_COOKIE_NAME = 'pmis_session_device';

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
  revoke_reason: string | null;
  device_bound: boolean;
  ip_bound_mode: number;
  bound_ip: string | null;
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

/** ARCH46-31 IP binding check. Mode 0 (off) always passes; mode 2 needs the exact address; mode 1
 * needs the same network (IPv4 /24, IPv6 /64) so ordinary movement inside one site or carrier NAT
 * pool keeps working while a stolen cookie used from another network fails. IPv4-mapped IPv6
 * addresses compare as their IPv4 form. A bound session presented with no known address fails. */
export function ipBindingOk(mode: number, boundIp: string | null, ip: string | null): boolean {
  if (!mode) return true;
  if (!boundIp || !ip) return false;
  const norm = (v: string): string => {
    const s = v.trim().toLowerCase();
    return s.startsWith('::ffff:') && isIP(s.slice(7)) === 4 ? s.slice(7) : s;
  };
  const a = norm(boundIp); const b = norm(ip);
  if (mode === 2) return a === b;
  const net = (v: string): string | null => {
    if (isIP(v) === 4) return v.split('.').slice(0, 3).join('.');
    if (isIP(v) === 6) {
      const head = v.split('::')[0]!.split(':').filter(Boolean);
      const groups = v.includes('::') ? [...head, ...Array(Math.max(0, 8 - head.length - (v.split('::')[1]?.split(':').filter(Boolean).length ?? 0))).fill('0'), ...(v.split('::')[1]?.split(':').filter(Boolean) ?? [])] : head;
      return groups.slice(0, 4).map((g) => parseInt(g || '0', 16).toString(16)).join(':');
    }
    return null;
  };
  const na = net(a); const nb = net(b);
  return na !== null && na === nb;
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
  constructor(
    private readonly db: DbService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async create(userId: string, method: AuthMethod, ip: string | null, userAgent: string | undefined): Promise<{ token: string; csrf: string; id: string }> {
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(32).toString('base64url');
    const ipValue = ip && isIP(ip) ? ip : null;
    const ua = userAgent ? userAgent.slice(0, 400) : null;
    // 10860: an expired trial set to block sign-in refuses every new session (local, two-factor, passkey,
    // device code, enrolment, SSO) at this one door; a System Admin is exempt inside the function.
    const trial = await this.db.tx.$queryRaw<{ b: string }[]>(Prisma.sql`SELECT client_trial_enforcement(${userId}::uuid) AS b`);
    if (trial[0]?.b === 'block_signin') {
      throw new ProblemException(403, 'trial_expired', { detail: 'The trial period has ended. A System Admin can still sign in.' });
    }
    // auth_session_create (migration 0014) checks the account and the recent password check, and sets the 12-hour limit.
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT auth_session_create(${userId}::uuid, ${sha256Hex(token)}, ${method}::"AuthMethod", ${csrf}, ${ipValue}::inet, ${ua})::text AS id`);
    return { token, csrf, id: rows[0]!.id };
  }

  /** Finds the live session behind a cookie token, with its user. Null when unknown, revoked or past a limit. */
  async load(token: string, onExpired?: (sessionId: string) => void, deviceCookie?: string | null, ip?: string | null): Promise<{ session: SessionRow; user: UserRow } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const rows = await this.db.client.$queryRaw<LoadedRow[]>(Prisma.sql`
      SELECT s.id::text AS id, s.auth_method::text AS auth_method, s.csrf_token, s.created_at, s.last_activity_at, s.expires_at,
             s.stepup_at, s.two_factor, now() AS db_now,
             (s.revoked_at IS NULL AND s.expires_at > now() AND s.last_activity_at > now() - make_interval(hours => ops_limit('session.idle_hours'))) AS valid,
             (s.revoked_at IS NOT NULL) AS revoked, s.revoke_reason,
             (s.device_bound AND ops_limit('session.bind_device') = 1) AS device_bound,
             (CASE WHEN ops_limit('session.bind_ip') = 0 THEN 0 ELSE s.ip_bound_mode END) AS ip_bound_mode,
             s.bound_ip::text AS bound_ip,
             u.id::text AS user_id, u.status::text AS user_status, u.email, u.display_name, u.employee_id, u.phone, u.locale, u.theme,
             u.ui_brand, ui_effective_brand(u.ui_brand) AS brand
      FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${sha256Hex(token)}`);
    const r = rows[0];
    if (r && !r.valid && !r.revoked && onExpired) onExpired(r.id); // migration 0045: security log session_expired (once per session)
    if (r?.revoked && r.revoke_reason === 'session_limit_replaced') {
      throw new ProblemException(401, 'unauthenticated', { detail: 'A newer sign-in ended this session because of the session limit.', extra: { session_reason: 'session_limit_replaced' } });
    }
    if (!r || !r.valid) return null;
    // Internal post-sign-in loads omit this argument. Every HTTP session load is
    // through SessionGuard, which passes the cookie or null (never undefined).
    if (r.device_bound && deviceCookie !== undefined && (!deviceCookie || !safeEqual(deviceCookie, this.deviceProof(token)))) return null;
    // ARCH46-31: same contract as the device proof -- internal loads omit ip (undefined) and skip
    // the check; every HTTP load through SessionGuard passes the request address or null.
    // Turning session.bind_ip off releases binding (the SELECT above zeroes the mode).
    if (ip !== undefined && !ipBindingOk(r.ip_bound_mode, r.bound_ip, ip)) return null;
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

  private deviceProof(token: string): string {
    return createHmac('sha256', this.config.contextKey).update(`session-device:${token}`).digest('base64url');
  }

  setCookie(res: Response, token: string): void {
    // Independent cookie proof: knowing the session token alone cannot generate it.
    res.cookie(SESSION_DEVICE_COOKIE, this.deviceProof(token), {
      httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path: '/api',
      maxAge: limit('session.absolute_hours') * 3600 * 1000,
    });
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: 'strict',
      path: '/api',
      maxAge: limit('session.absolute_hours') * 3600 * 1000,
    });
  }

  clearCookie(res: Response): void {
    res.clearCookie(SESSION_DEVICE_COOKIE, { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path: '/api' });
    res.clearCookie(LEGACY_DEVICE_COOKIE_NAME, { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path: '/api' });
    res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path: '/api' });
    res.clearCookie(LEGACY_COOKIE_NAME, { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path: '/api' });
  }
}
