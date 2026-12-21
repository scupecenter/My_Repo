import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { CookieOptions, Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import type { AuthMethod, SessionRow, UserRow, UserStatus } from './auth.types';
import { decryptSecret, encryptSecret, parseEncKey } from './totp';
import { cookiePolicy, deviceFingerprint, ipBindingKey, sessionPolicy } from './session-policy';

export const COOKIE_NAME = 'sham_session';
export const LEGACY_COOKIE_NAME = 'pmis_session';
/** __Host- form (Secure, Path=/, no Domain): a subdomain cannot plant or overwrite the session cookie. */
export const HOST_COOKIE_NAME = '__Host-sham_session';
/** Authenticated data for the session-cookie envelope: binds the ciphertext to this use, so a TOTP envelope cannot be replayed as a cookie. */
const COOKIE_AAD = 'pmis-session-cookie';

interface LoadedRow {
  id: string;
  auth_method: AuthMethod;
  csrf_token: string;
  created_at: Date;
  last_activity_at: Date;
  expires_at: Date;
  stepup_at: Date | null;
  two_factor: boolean;
  remember_me: boolean;
  idle_hours: number;
  binding_mode: 'off' | 'monitor' | 'enforce';
  binding_ip_mode: number;
  binding_fingerprint_mode: number;
  binding_mismatch_action: number;
  binding_challenged_at: Date | null;
  device_fingerprint_hash: string | null;
  bound_ip_key: string | null;
  device_key: string | null;
  privilege_epoch: bigint;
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
    if (part.slice(0, i).trim() === name) {
      const raw = part.slice(i + 1).trim();
      // Express percent-encodes the value it sets (encodeURIComponent), so the encrypted session cookie is
      // issued as v1%3A... and a browser sends it back exactly so. Decode it here, so load() sees the v1:
      // envelope; a plain token carries no escapes, so decoding is a no-op for it. A malformed escape keeps the raw value.
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return undefined;
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Sessions in user_sessions (ADR 0012 section 4). The cookie holds a random 32-byte token; only its SHA-256 is stored.
 * Idle limit 1 h (sliding) and absolute limit 8 h by default (Settings > Security > Limits); revoking sets revoked_at, rows are never deleted.
 */
@Injectable()
export class SessionService {
  private readonly cookieKey: Buffer;

  constructor(
    private readonly db: DbService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    const cookieKey = parseEncKey(config.totpEncKey);
    if (!cookieKey) throw new Error('TOTP_ENC_KEY must be 32 bytes (64 hex characters or base64)');
    this.cookieKey = cookieKey;
  }

  async create(
    userId: string, method: AuthMethod, ip: string | null, userAgent: string | undefined,
    options: { rememberMe?: boolean; headers?: Record<string, string | string[] | undefined> } = {},
  ): Promise<{ token: string; csrf: string; id: string; rememberMe: boolean; idleHours: number; absoluteHours: number; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(32).toString('base64url');
    const ipValue = ip && isIP(ip) ? ip : null;
    const ua = userAgent ? userAgent.slice(0, 400) : null;
    // auth_session_create (migration 0014) checks the account and the recent password check.
    // auth_session_policy_apply (4007) then snapshots remember-me/binding and enforces concurrent limits.
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT auth_session_create(${userId}::uuid, ${sha256Hex(token)}, ${method}::"AuthMethod", ${csrf}, ${ipValue}::inet, ${ua})::text AS id`);
    const id = rows[0]!.id;
    const policy = sessionPolicy();
    const headers = options.headers ?? (userAgent ? { 'user-agent': userAgent } : {});
    const fingerprint = deviceFingerprint(headers, policy.bindingFingerprintMode);
    const boundIpKey = ipBindingKey(ip, policy.bindingIpMode);
    const deviceKey = fingerprint ?? boundIpKey ?? (ipValue ? `ip:${ipValue}` : null);
    const applied = await this.db.tx.$queryRaw<{ r: { remember_me: boolean; idle_hours: number; absolute_hours: number; expires_at: string } }[]>(Prisma.sql`
      SELECT auth_session_policy_apply(${id}::uuid, ${options.rememberMe === true}::boolean, ${fingerprint}::text,
        ${boundIpKey}::text, ${deviceKey}::text) AS r`);
    const r = applied[0]!.r;
    return { token, csrf, id, rememberMe: r.remember_me, idleHours: r.idle_hours, absoluteHours: r.absolute_hours, expiresAt: new Date(r.expires_at) };
  }

  /** Raw token behind a cookie value (encrypted envelope or legacy plain token), or null when malformed. */
  rawToken(token: string): string | null {
    const raw = token.startsWith('v1:') ? this.decryptCookie(token) : token;
    return raw && /^[A-Za-z0-9_-]{43}$/.test(raw) ? raw : null;
  }

  /** Finds the live session behind a cookie token, with its user. Null when unknown, revoked or past a limit. */
  async load(token: string, onExpired?: (sessionId: string) => void): Promise<{ session: SessionRow; user: UserRow } | null> {
    // A cookie issued after encryption holds the v1: envelope; a plain cookie issued before it still works until it ends.
    const raw = this.rawToken(token);
    if (!raw) return null;
    const rows = await this.db.client.$queryRaw<LoadedRow[]>(Prisma.sql`
      SELECT s.id::text AS id, s.auth_method::text AS auth_method, s.csrf_token, s.created_at, s.last_activity_at, s.expires_at,
             s.stepup_at, s.two_factor, s.remember_me, session_effective_idle_hours(s.remember_me, s.idle_hours) AS idle_hours,
             s.binding_mode, s.binding_ip_mode, s.binding_fingerprint_mode, s.binding_mismatch_action,
             s.binding_challenged_at, s.device_fingerprint_hash, s.bound_ip_key, s.device_key, s.privilege_epoch, now() AS db_now,
             (s.revoked_at IS NULL AND s.expires_at > now() AND s.last_activity_at > now() - make_interval(hours => session_effective_idle_hours(s.remember_me, s.idle_hours))) AS valid,
             (s.revoked_at IS NOT NULL) AS revoked,
             u.id::text AS user_id, u.status::text AS user_status, u.email, u.display_name, u.employee_id, u.phone, u.locale, u.theme,
             u.ui_brand, ui_effective_brand(u.ui_brand) AS brand
      FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${sha256Hex(raw)}`);
    const r = rows[0];
    if (r && !r.valid && !r.revoked && onExpired) onExpired(r.id); // migration 0045: security log session_expired (once per session)
    if (!r || !r.valid) return null;
    return {
      session: {
        id: r.id, authMethod: r.auth_method, csrfToken: r.csrf_token, createdAt: r.created_at, lastActivityAt: r.last_activity_at,
        expiresAt: r.expires_at, stepupAt: r.stepup_at, twoFactor: r.two_factor, rememberMe: r.remember_me, idleHours: r.idle_hours,
        bindingMode: r.binding_mode, bindingIpMode: (r.binding_ip_mode === 0 || r.binding_ip_mode === 2 ? r.binding_ip_mode : 1),
        bindingFingerprintMode: (r.binding_fingerprint_mode === 0 || r.binding_fingerprint_mode === 1 ? r.binding_fingerprint_mode : 2),
        bindingMismatchAction: (r.binding_mismatch_action === 1 || r.binding_mismatch_action === 2 ? r.binding_mismatch_action : 0),
        bindingChallengedAt: r.binding_challenged_at, deviceFingerprintHash: r.device_fingerprint_hash,
        boundIpKey: r.bound_ip_key, deviceKey: r.device_key, privilegeEpoch: r.privilege_epoch, dbNow: r.db_now,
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

  /**
   * Rotates the session token and CSRF token in place (step-up, password change): the old cookie stops
   * working at once, so a token captured before the privilege change cannot ride the new privilege.
   * auth_session_rotate (migration 4006) checks the verified context owns the session; pmis_app has no
   * UPDATE on token_hash/csrf_token itself. With stepUp it also stamps stepup_at, atomically.
   */
  async rotate(id: string, stepUp: boolean): Promise<{ token: string; csrf: string; stepupAt: Date | null }> {
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(32).toString('base64url');
    const rows = await this.db.tx.$queryRaw<{ stepup_at: Date | null }[]>(Prisma.sql`
      SELECT auth_session_rotate(${id}::uuid, ${sha256Hex(token)}, ${csrf}, ${stepUp}::boolean) AS stepup_at`);
    return { token, csrf, stepupAt: rows[0]?.stepup_at ?? null };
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

  /**
   * Optional IP/fingerprint binding (4007). Compares the request with the snapshot (or current policy when
   * apply-to-existing is on); a mismatch is audited in the database and may revoke or step-up-challenge.
   */
  async checkBinding(session: SessionRow, rawToken: string, req: Request): Promise<'ok' | 'monitor' | 'grace' | 'revoke' | 'step_up'> {
    const policy = sessionPolicy();
    const mode = policy.policyApplyExisting ? policy.bindingMode : session.bindingMode;
    if (mode === 'off') return 'ok';
    // Compare with the modes the snapshot was taken under: a later settings change of exact/subnet or
    // fingerprint shape must not manufacture a mismatch. Apply-to-existing still governs mode/action in
    // auth_session_binding_check, and a step-up rebind refreshes the snapshot to the current modes.
    const ipMode = session.bindingIpMode;
    const fingerprintMode = session.bindingFingerprintMode;
    const fingerprint = deviceFingerprint(req.headers, fingerprintMode);
    const seenIpKey = ipBindingKey(req.ip ?? null, ipMode);
    const ipMismatch = ipMode !== 0 && session.boundIpKey !== null && seenIpKey !== null && session.boundIpKey !== seenIpKey;
    const fingerprintMismatch = fingerprintMode !== 0 && session.deviceFingerprintHash !== null && fingerprint !== null
      && session.deviceFingerprintHash !== fingerprint;
    if (!ipMismatch && !fingerprintMismatch) return 'ok';
    const mismatchKey = sha256Hex(`${seenIpKey ?? ''}\n${fingerprint ?? ''}`);
    const rows = await this.db.client.$queryRaw<{ r: 'ok' | 'monitor' | 'grace' | 'revoke' | 'step_up' }[]>(Prisma.sql`
      SELECT auth_session_binding_check(${session.id}::uuid, ${sha256Hex(rawToken)}, ${fingerprint}::text,
        ${seenIpKey}::text, ${mismatchKey}::text) AS r`);
    return rows[0]?.r ?? 'revoke';
  }

  /** Rebind after a successful step-up (inside the signed request transaction). */
  async rebind(session: SessionRow, req: Request): Promise<void> {
    const policy = sessionPolicy();
    const fingerprint = deviceFingerprint(req.headers, policy.bindingFingerprintMode);
    const boundIpKey = ipBindingKey(req.ip ?? null, policy.bindingIpMode);
    const deviceKey = fingerprint ?? boundIpKey ?? (req.ip && isIP(req.ip) ? `ip:${req.ip}` : null);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT auth_session_rebind(${session.id}::uuid, ${fingerprint}::text, ${boundIpKey}::text, ${deviceKey}::text)`);
  }

  csrfOk(session: SessionRow, req: Request): boolean {
    const sent = req.header('x-csrf-token');
    return !!sent && safeEqual(sent, session.csrfToken);
  }

  /**
   * Session cookie from Settings > Security > Limits (4007), with guardrails in session-policy.ts:
   * HttpOnly always, host-only (no Domain), Secure never weakened, __Host- only as RFC 6265bis allows.
   * The value is the token encrypted (AES-256-GCM): the raw session token is never stored as clear text.
   */
  setCookie(res: Response, token: string, session?: { rememberMe: boolean; idleHours?: number; expiresAt: Date }): void {
    const policy = sessionPolicy();
    const rememberMe = session?.rememberMe ?? false;
    const absoluteHours = rememberMe ? policy.rememberAbsoluteHours : policy.absoluteHours;
    const idleHours = session?.idleHours ?? (rememberMe ? policy.rememberIdleHours : policy.idleHours);
    const remainingMs = session ? Math.max(0, session.expiresAt.getTime() - Date.now()) : undefined;
    const c = cookiePolicy({ deploymentSecure: this.config.cookieSecure, rememberMe, absoluteHours, idleHours, remainingMs });
    res.cookie(c.name, encryptSecret(this.cookieKey, COOKIE_AAD, Buffer.from(token, 'utf8')), {
      httpOnly: true,
      secure: c.secure,
      sameSite: c.sameSite,
      path: c.path,
      ...(c.maxAgeMs === undefined ? {} : { maxAge: c.maxAgeMs }),
      ...(c.partitioned ? { partitioned: true } : {}),
      priority: c.priority,
    } as CookieOptions);
    if (policy.cookieClearLegacy) {
      if (c.name !== HOST_COOKIE_NAME) res.clearCookie(HOST_COOKIE_NAME, { httpOnly: true, secure: true, sameSite: 'strict', path: '/' });
      if (!(c.name === COOKIE_NAME && c.path === '/api')) {
        res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: c.secure, sameSite: c.sameSite, path: '/api' });
      }
      if (!(c.name === COOKIE_NAME && c.path === '/')) {
        res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: c.secure, sameSite: c.sameSite, path: '/' });
      }
    }
  }

  clearCookie(res: Response): void {
    const policy = sessionPolicy();
    const c = cookiePolicy({
      deploymentSecure: this.config.cookieSecure, rememberMe: false,
      absoluteHours: policy.absoluteHours, idleHours: policy.idleHours,
    });
    const part = c.partitioned ? { partitioned: true } : {};
    res.clearCookie(HOST_COOKIE_NAME, { httpOnly: true, secure: true, sameSite: c.sameSite, path: '/', ...part });
    res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: c.secure, sameSite: c.sameSite, path: '/api', ...part });
    res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: c.secure, sameSite: c.sameSite, path: '/', ...part });
    if (policy.cookieClearLegacy) {
      res.clearCookie(LEGACY_COOKIE_NAME, { httpOnly: true, secure: c.secure, sameSite: c.sameSite, path: '/api' });
      res.clearCookie(LEGACY_COOKIE_NAME, { httpOnly: true, secure: c.secure, sameSite: c.sameSite, path: '/' });
    }
  }

  /** Decrypts a session-cookie envelope; null when it is not a cookie this key issued (tampered, or another key). */
  private decryptCookie(envelope: string): string | null {
    try {
      return decryptSecret(this.cookieKey, COOKIE_AAD, envelope).toString('utf8');
    } catch {
      return null;
    }
  }
}
