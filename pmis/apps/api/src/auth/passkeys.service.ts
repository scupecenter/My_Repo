import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { z } from 'zod';
import { RateLimiter } from './rate-limiter';
import type { AuthContext } from './auth.types';
import { StepUpService } from './step-up.service';
import { TwoFactorService } from './two-factor.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { DEFAULT_DISPLAY_NAME } from '../settings/system-identifier';
import {
  authenticationOptions, finishAuthentication, finishRegistration, publicKeyFromText, publicKeyToText, registrationOptions, type RpConfig,
} from './webauthn';

const SETTING_PER_MINUTE = 10;
const ENROL_PER_MINUTE = 10;
const reason = z.string().trim().min(3).max(900);
const assertion = z.record(z.string(), z.unknown()).refine((o) => typeof o.id === 'string' && typeof o.response === 'object' && o.response !== null, { message: 'not a WebAuthn response' });
const putBody = z.object({ enabled: z.boolean(), reason, base_url: z.string().max(253).nullable().optional() }).strict();
const verifyBody = z.object({ label: z.string().trim().min(1).max(80), response: assertion }).strict();
export const passkeySignInBody = z.object({ response: assertion }).strict();
const revokeBody = z.object({ reason }).strict();

export interface PasskeySettingDto { enabled: boolean; ready: boolean; not_ready_reason: 'disabled' | 'base_url_missing' | 'base_url_not_https' | null; not_ready_detail_en: string | null; not_ready_detail_ar: string | null; updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
  /** The address stored in the setting (security.passkeys), or null when none is stored. */ base_url: string | null;
  /** The address the relying party actually uses: the stored setting first, APP_BASE_URL second, or null. */ effective_base_url: string | null;
  /** Where the effective address comes from: the stored setting, the server env, or neither. */ base_url_source: 'setting' | 'env' | null;
  /** The server env address (APP_BASE_URL), or null when the server sets none: what clearing the stored address falls back to. */ env_base_url: string | null }
export interface PasskeyItem { id: string; label: string; created_at: string; last_used_at: string | null; device_type: string; backed_up: boolean }

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
/** The challenge the browser signed sits in clientDataJSON; the stored hash is how the single-use challenge is found again. */
function challengeOf(response: Record<string, unknown>): string | null {
  try {
    const r = response.response as Record<string, unknown>;
    const cd = JSON.parse(Buffer.from(String(r.clientDataJSON), 'base64url').toString('utf8')) as { challenge?: unknown };
    return typeof cd.challenge === 'string' && /^[A-Za-z0-9_-]{16,200}$/.test(cd.challenge) ? cd.challenge : null;
  } catch { return null; }
}

/** The longest base URL the setting accepts (253 characters, the same limit as the database door). */
const BASE_URL_MAX = 253;

/**
 * Normalises a base URL an admin typed, or null when it is absent or blank (blank clears the stored address back to the server env).
 * Refused with a plain 400 when it is not a usable address: https, or http for localhost only; no user, password, query or fragment.
 * Mirrors passkey_base_url_valid() of migration 9634: the same text must pass in both places.
 */
export function parsePasskeyBaseUrl(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ProblemException(400, 'validation_failed', { detail: 'Enter the public address of the workspace starting with https://.' });
  const t = value.trim();
  if (t === '') return null;
  if (t.length > BASE_URL_MAX) throw new ProblemException(400, 'validation_failed', { detail: 'Enter the public address of the workspace starting with https://.' });
  let u: URL;
  try { u = new URL(t); } catch { throw new ProblemException(400, 'validation_failed', { detail: 'Enter the public address of the workspace starting with https://.' }); }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new ProblemException(400, 'validation_failed', { detail: 'Enter the public address of the workspace starting with https:// (http only for localhost).' });
  if (u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '') throw new ProblemException(400, 'validation_failed', { detail: 'Enter the public address of the workspace starting with https://.' });
  if (u.port !== '' && (Number(u.port) < 1 || Number(u.port) > 65535)) throw new ProblemException(400, 'validation_failed', { detail: 'Enter the public address of the workspace starting with https://.' });
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
  const out = `${u.origin}${path}`;
  if (out.length > BASE_URL_MAX) throw new ProblemException(400, 'validation_failed', { detail: 'Enter the public address of the workspace starting with https://.' });
  return out;
}

/** The relying party for one base URL, or null when there is none or it is not usable (not https, other than localhost). */
export function passkeyRpConfig(baseUrl: string | null | undefined, rpName?: string | null): RpConfig | null {
  if (!baseUrl) return null;
  try {
    const u = new URL(baseUrl);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    // The name the authenticator shows comes from the one display-name source: the
    // manager-set product name (ui.product_name) when rp() reads it, else the default
    // display name derived from the single system identifier. No legacy name remains.
    const name = (rpName ?? '').trim().slice(0, 60) || DEFAULT_DISPLAY_NAME;
    return { rpId: u.hostname, rpName: name, origins: [u.origin] };
  } catch { return null; }
}

/** The stored setting first, the server env (APP_BASE_URL) second, or null when neither is set. */
export function resolvePasskeyBaseUrl(stored: string | null | undefined, envBaseUrl: string | undefined): string | null {
  return stored ?? envBaseUrl ?? null;
}

/** Adds the effective address, where it comes from, and readiness to a passkey_state() row. */
function withEffectiveBaseUrl(
  row: Omit<PasskeySettingDto, 'ready' | 'not_ready_reason' | 'not_ready_detail_en' | 'not_ready_detail_ar' | 'effective_base_url' | 'base_url_source' | 'env_base_url'>, envBaseUrl: string | undefined,
): PasskeySettingDto {
  const stored = row.base_url ?? null;
  const effective = resolvePasskeyBaseUrl(stored, envBaseUrl);
  const ready = passkeyRpConfig(effective) !== null;
  const not_ready_reason = ready ? (row.enabled ? null : 'disabled' as const)
    : !effective ? 'base_url_missing' as const : 'base_url_not_https' as const;
  const details = {
    disabled: ['Passkeys are turned off. A System Admin can turn them on in Settings > Security > Passkeys.', 'مفاتيح المرور متوقفة. يستطيع مسؤول النظام تفعيلها من الإعدادات > الأمان > مفاتيح المرور.'],
    base_url_missing: ['Passkeys need the public address of the workspace. Enter the base URL (https) in Settings > Security > Passkeys.', 'مفاتيح المرور تحتاج عنوان مساحة العمل العام. أدخل العنوان الأساسي (https) من الإعدادات > الأمان > مفاتيح المرور.'],
    base_url_not_https: ['The workspace address must be https (http is allowed for localhost only) before passkeys can be used.', 'يجب أن يكون عنوان مساحة العمل https (يُسمح http للمضيف المحلي فقط) قبل استخدام مفاتيح المرور.'],
  } as const;
  return { ...row, env_base_url: envBaseUrl ?? null, effective_base_url: effective, base_url_source: stored ? 'setting' : effective ? 'env' : null, ready,
    not_ready_reason, not_ready_detail_en: not_ready_reason ? details[not_ready_reason][0] : null,
    not_ready_detail_ar: not_ready_reason ? details[not_ready_reason][1] : null };
}


export interface PasskeyConnectionTestDto {
  ok: boolean;
  base_url: string | null;
  rp_id: string | null;
  origin: string | null;
  http_status: number | null;
  webauthn_discovery: 'found' | 'not_found' | 'invalid' | 'not_checked';
  reason: 'ok' | 'base_url_missing' | 'base_url_not_https' | 'private_address' | 'unreachable' | 'redirect' | 'http_error' | 'discovery_invalid';
  detail_en: string;
  detail_ar: string;
  checked_at: string;
}

const testBody = z.object({ base_url: z.string().max(253).nullable().optional() }).strict();
const PROBE_TIMEOUT_MS = 5000;

/** True for loopback, private, link-local, multicast, documentation and other non-public addresses (SSRF guard for the live probe). */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a, b, c] = v4.split('.').map(Number) as [number, number, number, number];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2))
      || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  return v6 === '::1' || v6 === '::' || v6.startsWith('fe8') || v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb')
    || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('ff') || v6.startsWith('2001:db8');
}

type ProbeFetch = (url: string, init: { method: string; redirect: 'manual'; signal: AbortSignal; headers: Record<string, string> }) => Promise<{ status: number; text(): Promise<string> }>;
type ProbeLookup = (hostname: string) => Promise<{ address: string }[]>;

const probeResult = (base: Partial<PasskeyConnectionTestDto> & Pick<PasskeyConnectionTestDto, 'ok' | 'reason' | 'detail_en' | 'detail_ar'>): PasskeyConnectionTestDto => ({
  base_url: null, rp_id: null, origin: null, http_status: null, webauthn_discovery: 'not_checked',
  checked_at: new Date().toISOString(), ...base,
});

/**
 * Live connection test for the workspace address (migration 9634): a real HTTPS request from the server to the
 * WebAuthn related-origins discovery document (/.well-known/webauthn) of the address an admin typed (or the one
 * in force), falling back to the address itself when no discovery document exists. The result is honest: a
 * redirect, an HTTP error, a discovery document that does not list this origin, a private address or an
 * unreachable host all report ok=false with the reason; nothing is saved and no secret is sent or returned.
 * SSRF guard: https only (http for localhost), no credentials/query/fragment (parsePasskeyBaseUrl), redirects
 * are never followed, the answer body is read only to check the listed origins, and a hostname resolving to a
 * non-public address is refused before any request (localhost itself is allowed for development installs).
 */
export async function probePasskeyBaseUrl(
  baseUrl: string | null,
  deps: { fetchFn?: ProbeFetch; lookupFn?: ProbeLookup } = {},
): Promise<PasskeyConnectionTestDto> {
  if (!baseUrl) {
    return probeResult({ ok: false, reason: 'base_url_missing',
      detail_en: 'No workspace address is set. Enter the base URL (https) first, then test it.',
      detail_ar: 'لا يوجد عنوان لمساحة العمل. أدخل العنوان الأساسي (https) أولاً ثم اختبره.' });
  }
  const rp = passkeyRpConfig(baseUrl);
  if (!rp) {
    return probeResult({ ok: false, reason: 'base_url_not_https', base_url: baseUrl,
      detail_en: 'The workspace address must be https (http is allowed for localhost only).',
      detail_ar: 'يجب أن يكون عنوان مساحة العمل https (يُسمح http للمضيف المحلي فقط).' });
  }
  const u = new URL(baseUrl);
  const here = { base_url: baseUrl, rp_id: rp.rpId, origin: u.origin };
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (!local) {
    try {
      const lookupFn = deps.lookupFn ?? (async (h: string) => lookup(h, { all: true }));
      const addrs = isIP(u.hostname) ? [{ address: u.hostname }] : await lookupFn(u.hostname);
      if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) {
        return probeResult({ ...here, ok: false, reason: 'private_address',
          detail_en: 'This address resolves to a private or non-public network address, so it was not contacted. Enter the public https address of the workspace.',
          detail_ar: 'هذا العنوان يشير إلى عنوان شبكة خاص أو غير عام، فلم يتم الاتصال به. أدخل عنوان https العام لمساحة العمل.' });
      }
    } catch {
      return probeResult({ ...here, ok: false, reason: 'unreachable',
        detail_en: 'The address could not be resolved (DNS). Check the spelling and that the name exists publicly.',
        detail_ar: 'تعذر حلّ العنوان (DNS). تحقق من كتابته ومن وجود الاسم علناً.' });
    }
  }
  const fetchFn: ProbeFetch = deps.fetchFn ?? ((url, init) => fetch(url, init));
  const get = (url: string) => fetchFn(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), headers: { accept: 'application/json, text/html;q=0.5' } });
  try {
    const wellKnown = await get(`${u.origin}/.well-known/webauthn`);
    if (wellKnown.status >= 300 && wellKnown.status < 400) {
      return probeResult({ ...here, ok: false, reason: 'redirect', http_status: wellKnown.status,
        detail_en: `The address redirects (HTTP ${wellKnown.status}). Passkeys need the final https address itself, without a redirect.`,
        detail_ar: `العنوان يعيد التوجيه (HTTP ${wellKnown.status}). مفاتيح المرور تحتاج عنوان https النهائي نفسه دون إعادة توجيه.` });
    }
    if (wellKnown.status === 200) {
      let origins: unknown = null;
      try { origins = (JSON.parse(await wellKnown.text()) as { origins?: unknown }).origins; } catch { origins = null; }
      if (Array.isArray(origins) && origins.includes(u.origin)) {
        return probeResult({ ...here, ok: true, reason: 'ok', http_status: 200, webauthn_discovery: 'found',
          detail_en: `Reachable over HTTPS and the WebAuthn discovery document lists this origin. Relying party: ${rp.rpId}.`,
          detail_ar: `يمكن الوصول إليه عبر HTTPS ومستند اكتشاف WebAuthn يذكر هذا الأصل. الطرف المعتمد: ${rp.rpId}.` });
      }
      return probeResult({ ...here, ok: false, reason: 'discovery_invalid', http_status: 200, webauthn_discovery: 'invalid',
        detail_en: 'The address answers over HTTPS, but its WebAuthn discovery document does not list this origin, so passkeys would be refused.',
        detail_ar: 'العنوان يرد عبر HTTPS، لكن مستند اكتشاف WebAuthn عنده لا يذكر هذا الأصل، فستُرفض مفاتيح المرور.' });
    }
    if (wellKnown.status !== 404 && wellKnown.status !== 410) {
      return probeResult({ ...here, ok: false, reason: 'http_error', http_status: wellKnown.status,
        detail_en: `The address answered HTTP ${wellKnown.status} for the WebAuthn discovery document. Check that the workspace is served at this address.`,
        detail_ar: `ردّ العنوان بـ HTTP ${wellKnown.status} على مستند اكتشاف WebAuthn. تحقق أن مساحة العمل تُقدَّم على هذا العنوان.` });
    }
    const root = await get(baseUrl);
    if (root.status >= 300 && root.status < 400) {
      return probeResult({ ...here, ok: false, reason: 'redirect', http_status: root.status, webauthn_discovery: 'not_found',
        detail_en: `The address redirects (HTTP ${root.status}). Passkeys need the final https address itself, without a redirect.`,
        detail_ar: `العنوان يعيد التوجيه (HTTP ${root.status}). مفاتيح المرور تحتاج عنوان https النهائي نفسه دون إعادة توجيه.` });
    }
    if (root.status >= 200 && root.status < 300) {
      return probeResult({ ...here, ok: true, reason: 'ok', http_status: root.status, webauthn_discovery: 'not_found',
        detail_en: `Reachable over HTTPS (HTTP ${root.status}); no WebAuthn discovery document, which is fine for a single address. Relying party: ${rp.rpId}.`,
        detail_ar: `يمكن الوصول إليه عبر HTTPS (HTTP ${root.status})؛ لا يوجد مستند اكتشاف WebAuthn، وهذا مقبول لعنوان واحد. الطرف المعتمد: ${rp.rpId}.` });
    }
    return probeResult({ ...here, ok: false, reason: 'http_error', http_status: root.status, webauthn_discovery: 'not_found',
      detail_en: `The address answered HTTP ${root.status}. Check that the workspace is served at this address.`,
      detail_ar: `ردّ العنوان بـ HTTP ${root.status}. تحقق أن مساحة العمل تُقدَّم على هذا العنوان.` });
  } catch {
    return probeResult({ ...here, ok: false, reason: 'unreachable',
      detail_en: 'The address could not be reached over HTTPS (connection or TLS failure, or it timed out). Check the address, its certificate and that it is reachable from the server.',
      detail_ar: 'تعذر الوصول إلى العنوان عبر HTTPS (فشل اتصال أو شهادة، أو انتهت المهلة). تحقق من العنوان وشهادته ومن إمكان الوصول إليه من الخادم.' });
  }
}

/**
 * Passkeys (migration 0294, contract 0.15.194): an optional alternative to the authenticator-app code at the second step. Off until a System Admin turns it on, never
 * forced, never the only way in. The WebAuthn checks run through src/auth/webauthn.ts; the single-use challenge and the sign counter are enforced in the database.
 */
@Injectable()
export class PasskeyService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    private readonly access: AccessService,
    private readonly limiter: RateLimiter,
    private readonly twoFactor: TwoFactorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * The relying party comes from the public address of the workspace: the address stored in the setting first (migration 9634, passkey_base_url()),
   * APP_BASE_URL from the server environment second. Not set, or not https (other than localhost): the feature cannot be used. The mail links keep
   * reading APP_BASE_URL from the environment only; this setting feeds the passkey relying party alone.
   */
  async rp(): Promise<RpConfig | null> {
    const rows = await this.db.tx.$queryRaw<{ base_url: string | null; product_name: string | null }[]>(
      Prisma.sql`SELECT passkey_base_url() AS base_url, ui_product_name_public() ->> 'name' AS product_name`);
    return passkeyRpConfig(
      resolvePasskeyBaseUrl(rows[0]?.base_url ?? null, this.config.appBaseUrl),
      rows[0]?.product_name ?? null,
    );
  }

  private async need(): Promise<RpConfig> {
    const rp = await this.rp();
    if (!rp) throw new ProblemException(409, 'invalid_transition', { detail: 'Passkeys need the public address of the workspace. Enter the base URL (https) in Settings > Security > Passkeys, or set APP_BASE_URL on the server.' });
    return rp;
  }

  // ------------------------------------------------------------------ admin side
  /** GET /settings/passkeys (a security settings page: admins and allowed roles only, N-050) */
  async getSetting(): Promise<PasskeySettingDto> {
    await this.access.requireSecuritySettingsView();
    const rows = await this.db.tx.$queryRaw<{ r: Omit<PasskeySettingDto, 'ready' | 'not_ready_reason' | 'not_ready_detail_en' | 'not_ready_detail_ar' | 'effective_base_url' | 'base_url_source' | 'env_base_url'> }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    return withEffectiveBaseUrl(rows[0]!.r, this.config.appBaseUrl);
  }

  async setSetting(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PasskeySettingDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    const wait = await this.limiter.hit(`passkey-setting:${auth.user.id}`, SETTING_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    // Omitted = keep the stored address; null (or blank) = clear it back to the server env. An unusable address is refused here, before anything is stored.
    const nextBase = b.base_url === undefined ? undefined : parsePasskeyBaseUrl(b.base_url);
    const cur = await this.db.tx.$queryRaw<{ r: { base_url: string | null } }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    const toStore = nextBase === undefined ? (cur[0]!.r.base_url ?? null) : nextBase;
    if (b.enabled && !passkeyRpConfig(resolvePasskeyBaseUrl(toStore, this.config.appBaseUrl))) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'Passkeys need the public address of the workspace. Enter the base URL (https) in Settings > Security > Passkeys, or set APP_BASE_URL on the server.' });
    }
    const rows = await this.db.tx.$queryRaw<{ r: Omit<PasskeySettingDto, 'ready' | 'not_ready_reason' | 'not_ready_detail_en' | 'not_ready_detail_ar' | 'effective_base_url' | 'base_url_source' | 'env_base_url'> }[]>(
      Prisma.sql`SELECT admin_set_passkeys(${b.enabled}::boolean, ${b.reason}::text, ${etag}::int, ${toStore}::text) AS r`);
    return withEffectiveBaseUrl(rows[0]!.r, this.config.appBaseUrl);
  }

  /**
   * POST /settings/passkeys/test-connection (migration 9634): the live test from the screen. Tests the address
   * typed in the form when one is sent, otherwise the address in force (stored setting first, APP_BASE_URL
   * second). Admin only, step-up, rate-limited; saves nothing and returns an honest result either way.
   */
  async testConnection(auth: AuthContext, raw: unknown): Promise<PasskeyConnectionTestDto> {
    const b = parse(testBody, raw ?? {});
    const wait = await this.limiter.hit(`passkey-test:${auth.user.id}`, SETTING_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.access.requireSecuritySettingsView();
    await this.stepUp.require(auth);
    const typed = b.base_url === undefined ? undefined : parsePasskeyBaseUrl(b.base_url);
    if (typed !== undefined) return probePasskeyBaseUrl(typed);
    const cur = await this.db.tx.$queryRaw<{ r: { base_url: string | null } }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    return probePasskeyBaseUrl(resolvePasskeyBaseUrl(cur[0]!.r.base_url ?? null, this.config.appBaseUrl));
  }

  /** POST /users/{id}/passkeys/revoke: every passkey of one account (lost device). The authenticator code keeps working. */
  async adminRevoke(auth: AuthContext, userId: string, raw: unknown): Promise<{ revoked: number }> {
    const b = parse(revokeBody, raw);
    const wait = await this.limiter.hit(`passkey-admin-revoke:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT admin_passkey_revoke(${userId}::uuid, ${b.reason}::text) AS n`);
    return { revoked: rows[0]!.n };
  }

  // ------------------------------------------------------------------ the account holder
  async mine(auth: AuthContext): Promise<{ enabled: boolean; ready: boolean; can_add: boolean; not_ready_reason: string | null; items: PasskeyItem[] }> {
    const st = await this.db.tx.$queryRaw<{ r: { enabled: boolean } }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    const items = await this.db.tx.$queryRaw<{ r: PasskeyItem[] }[]>(Prisma.sql`SELECT passkey_list(${auth.user.id}::uuid) AS r`);
    const tf = await this.twoFactor.state(auth.user.id);
    const ready = (await this.rp()) !== null;
    const canAdd = tf.required && tf.enrolled;
    return { enabled: st[0]!.r.enabled, ready, can_add: canAdd, items: items[0]!.r,
      not_ready_reason: !st[0]!.r.enabled ? 'disabled' : !ready ? 'base_url_missing_or_not_https' : !canAdd ? 'two_factor_required_first' : null };
  }

  private async needEnabled(): Promise<void> {
    const st = await this.db.tx.$queryRaw<{ r: { enabled: boolean } }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    if (st[0]!.r.enabled !== true) throw new ProblemException(409, 'invalid_transition', { detail: 'Passkeys are not turned on.' });
  }

  private async needTwoFactor(userId: string): Promise<void> {
    const tf = await this.twoFactor.state(userId);
    if (!(tf.required && tf.enrolled)) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'A passkey is added next to the authenticator code. Turn on two-step verification first.' });
    }
  }

  async registerOptions(auth: AuthContext): Promise<Record<string, unknown>> {
    const rp = await this.need();
    const wait = await this.limiter.hit(`passkey-enrol:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    await this.needEnabled();
    await this.needTwoFactor(auth.user.id);
    const creds = await this.db.tx.$queryRaw<{ credential_id: string }[]>(Prisma.sql`SELECT credential_id FROM auth_passkey_creds(${auth.user.id}::uuid)`);
    const o = await registrationOptions(rp, { id: auth.user.id, name: auth.user.email, displayName: auth.user.displayName }, creds.map((c) => c.credential_id));
    await this.db.tx.$queryRaw(Prisma.sql`SELECT auth_passkey_challenge_create(${auth.user.id}::uuid, ${sha(o.challenge)}::text, 'register') AS until`);
    return o as unknown as Record<string, unknown>;
  }

  async registerVerify(auth: AuthContext, raw: unknown): Promise<PasskeyItem> {
    const rp = await this.need();
    const b = parse(verifyBody, raw);
    const wait = await this.limiter.hit(`passkey-enrol:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    await this.needEnabled();
    await this.needTwoFactor(auth.user.id);
    const ch = challengeOf(b.response);
    const taken = ch ? await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT auth_passkey_challenge_take(${auth.user.id}::uuid, ${sha(ch)}::text, 'register') AS ok`) : [];
    if (!ch || taken[0]?.ok !== true) throw new ProblemException(400, 'validation_failed', { detail: 'This passkey request expired. Start again.' });
    const np = await finishRegistration(rp, b.response, ch);
    if (!np) throw new ProblemException(400, 'validation_failed', { detail: 'The passkey could not be verified.' });
    const rows = await this.db.tx.$queryRaw<{ r: PasskeyItem }[]>(Prisma.sql`SELECT passkey_add(${np.credentialId}::text, ${publicKeyToText(np.publicKey)}::text,
      ${np.signCount}::bigint, ${np.transports}::text[], ${np.deviceType}::text, ${np.backedUp}::boolean, ${b.label}::text) AS r`);
    return rows[0]!.r;
  }

  async removeMine(auth: AuthContext, id: string): Promise<void> {
    const wait = await this.limiter.hit(`passkey-enrol:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: boolean }[]>(Prisma.sql`SELECT passkey_revoke(${id}::uuid) AS r`);
    if (!rows[0]!.r) throw problems.notFound();
  }

  // ------------------------------------------------------------------ sign-in (inside a transaction whose signed context names the user)
  /** Options for the second step, or null when the account has no active passkey (or the feature is off): the page then shows only the code. */
  async signInOptions(userId: string): Promise<Record<string, unknown> | null> {
    const rp = await this.rp();
    if (!rp) return null;
    const creds = await this.db.tx.$queryRaw<{ credential_id: string }[]>(Prisma.sql`SELECT credential_id FROM auth_passkey_creds(${userId}::uuid)`);
    if (creds.length === 0) return null;
    const o = await authenticationOptions(rp, creds.map((c) => c.credential_id));
    await this.db.tx.$queryRaw(Prisma.sql`SELECT auth_passkey_challenge_create(${userId}::uuid, ${sha(o.challenge)}::text, 'authenticate') AS until`);
    return o as unknown as Record<string, unknown>;
  }

  /** ok, or a reason: bad (does not verify or unknown key or expired challenge) | clone (the counter did not move forward). */
  async signInVerify(userId: string, response: Record<string, unknown>): Promise<'ok' | 'bad' | 'clone'> {
    const rp = await this.rp();
    const ch = challengeOf(response);
    if (!rp || !ch) return 'bad';
    const taken = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT auth_passkey_challenge_take(${userId}::uuid, ${sha(ch)}::text, 'authenticate') AS ok`);
    if (taken[0]?.ok !== true) return 'bad';
    const creds = await this.db.tx.$queryRaw<{ credential_id: string; public_key: string; sign_count: bigint; transports: string[] }[]>(
      Prisma.sql`SELECT credential_id, public_key, sign_count, transports FROM auth_passkey_creds(${userId}::uuid)`);
    const c = creds.find((x) => x.credential_id === response.id);
    if (!c) return 'bad';
    const v = await finishAuthentication(rp, response, ch, { credentialId: c.credential_id, publicKey: publicKeyFromText(c.public_key), signCount: Number(c.sign_count), transports: c.transports });
    if (!v) return 'bad';
    const used = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT auth_passkey_used(${userId}::uuid, ${c.credential_id}::text, ${v.newCounter}::bigint) AS r`);
    return used[0]!.r === 'ok' ? 'ok' : used[0]!.r === 'clone' ? 'clone' : 'bad';
  }
}
