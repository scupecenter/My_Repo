import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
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
import { isBlockedAddress, requestPinnedHttps, requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/outbound.service';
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
const deleteBody = z.object({ reason }).strict();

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

/** True for loopback, private, link-local, multicast, documentation and other non-public addresses (SSRF guard for the live probe).
 * Delegates to the one outbound address judge, so embedded-IPv4 forms (::ffff:127.0.0.1, NAT64, 6to4) are judged by the address inside. */
export function isPrivateAddress(ip: string): boolean {
  return isBlockedAddress(ip);
}

/** The discovery document is a small JSON list of origins; anything past this is not read into memory. */
const PROBE_MAX_BODY_BYTES = 64 * 1024;

type ProbeFetch = (url: string, init: { method: string; redirect: 'manual'; signal: AbortSignal; headers: Record<string, string> }) =>
  Promise<{ status: number; text(): Promise<string>; body?: ReadableStream<Uint8Array> | null; destroy?: () => void }>;

/** A resolution refusal from the pinned fetch: 'host not found' (DNS) or a non-public / non-https address. */
class ProbeResolveError extends Error {
  constructor(readonly resolveError: string) { super(resolveError); }
}

/**
 * One GET to a public https address, connected only to the addresses that passed the public-address
 * check in the same attempt (the pinnedFetch pattern of the outbound integrations): the name is
 * resolved once by resolveWebhookUrl and the socket is pinned to those addresses, so a second DNS
 * answer (rebinding) can never steer the request to a private address. Redirects are never followed.
 * With a body cap the answer is streamed and refused past the cap; with no cap the body is discarded
 * and only the status returns (the workspace root page itself is never read).
 */
async function pinnedFetch(url: string, maxResponseBytes: number | null): Promise<{ status: number; body: Buffer }> {
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new ProbeResolveError(resolved.error);
  const opts = { method: 'GET', headers: { accept: 'application/json, text/html;q=0.5' }, timeoutMs: PROBE_TIMEOUT_MS };
  if (maxResponseBytes === null) return { status: await requestPinnedHttps(resolved.target, opts), body: Buffer.alloc(0) };
  return requestPinnedHttpsBody(resolved.target, { ...opts, maxResponseBytes });
}

type PinnedFetch = typeof pinnedFetch;

const probeResult = (base: Partial<PasskeyConnectionTestDto> & Pick<PasskeyConnectionTestDto, 'ok' | 'reason' | 'detail_en' | 'detail_ar'>): PasskeyConnectionTestDto => ({
  base_url: null, rp_id: null, origin: null, http_status: null, webauthn_discovery: 'not_checked',
  checked_at: new Date().toISOString(), ...base,
});

/** Reads a localhost (development only) answer body under the same cap, streaming when the fetch offers a stream. */
async function readCapped(res: { text(): Promise<string>; body?: ReadableStream<Uint8Array> | null }): Promise<string> {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > PROBE_MAX_BODY_BYTES) throw new Error(`response body larger than ${PROBE_MAX_BODY_BYTES} bytes`);
    return text;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > PROBE_MAX_BODY_BYTES) {
      await reader.cancel().catch((err: unknown) => { console.warn('[p1] passkeys.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw new Error(`response body larger than ${PROBE_MAX_BODY_BYTES} bytes`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

/**
 * One GET to a development loopback address, without fetch: the hostname is picked from the two
 * allowed literals (never taken from the typed text), the port is a number, and the path is
 * restricted to plain URL path characters with no traversal segment, so the request can only ever
 * reach localhost or 127.0.0.1 on the typed port. Redirects are never followed (a 3xx returns as
 * the status). The body is read only when text() is called, streamed under the same cap; destroy()
 * drops an unread body.
 */
const loopbackFetch: ProbeFetch = (url, init) => new Promise((resolve, reject) => {
  let target: URL;
  try { target = new URL(url); } catch { reject(new Error('not a URL')); return; }
  if (target.hostname !== 'localhost' && target.hostname !== '127.0.0.1') { reject(new Error('loopback address only')); return; }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') { reject(new Error('http or https only')); return; }
  if (target.username !== '' || target.password !== '') { reject(new Error('no credentials in the URL')); return; }
  const path = `${target.pathname}${target.search}`;
  if (!/^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/?]*$/.test(path) || path.split('/').includes('..') || /(^|\/)(%2e){2}(\/|$)/i.test(path)) { reject(new Error('path not allowed')); return; }
  const hostname = target.hostname === 'localhost' ? 'localhost' : '127.0.0.1';
  const secure = target.protocol === 'https:';
  const port = target.port === '' ? (secure ? 443 : 80) : Number(target.port);
  const req = (secure ? httpsRequest : httpRequest)(
    { protocol: secure ? 'https:' : 'http:', hostname, port, path, method: init.method, headers: init.headers, signal: init.signal, agent: false },
    (res) => {
      let settled = false;
      resolve({
        status: res.statusCode ?? 0,
        destroy: () => { res.destroy(); req.destroy(); },
        text: async () => {
          if (settled) throw new Error('response body already read');
          settled = true;
          const chunks: Buffer[] = [];
          let total = 0;
          for await (const chunk of res) {
            const buf = chunk as Buffer;
            total += buf.length;
            if (total > PROBE_MAX_BODY_BYTES) {
              res.destroy();
              req.destroy();
              throw new Error(`response body larger than ${PROBE_MAX_BODY_BYTES} bytes`);
            }
            chunks.push(buf);
          }
          return Buffer.concat(chunks, total).toString('utf8');
        },
      });
    },
  );
  req.on('error', reject);
  req.end();
});

/**
 * Live connection test for the workspace address (migration 9634): a real HTTPS request from the server to the
 * WebAuthn related-origins discovery document (/.well-known/webauthn) of the address an admin typed (or the one
 * in force), falling back to the address itself when no discovery document exists. The result is honest: a
 * redirect, an HTTP error, a discovery document that does not list this origin, a private address or an
 * unreachable host all report ok=false with the reason; nothing is saved and no secret is sent or returned.
 * SSRF guard: https only (http for localhost outside production), no credentials/query/fragment
 * (parsePasskeyBaseUrl), redirects are never followed, and every public request goes through pinnedFetch —
 * resolved once, checked public, connected only to those pinned addresses, so DNS rebinding between the
 * check and the connect cannot reach a private address. The discovery body is capped at 64 KiB while it
 * streams; the root answer body is discarded unread. A localhost address is refused in production, so the
 * probe can never be aimed at a service on the server itself; outside production it stays available for
 * development installs, under the same body cap.
 */
export async function probePasskeyBaseUrl(
  baseUrl: string | null,
  deps: { pinnedFetchFn?: PinnedFetch; fetchFn?: ProbeFetch; nodeEnv?: string } = {},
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
  const nodeEnv = deps.nodeEnv ?? process.env.NODE_ENV ?? 'production';
  if (local && nodeEnv === 'production') {
    return probeResult({ ...here, ok: false, reason: 'private_address',
      detail_en: 'A localhost address is not tested in production, so the server is never aimed at itself. Enter the public https address of the workspace.',
      detail_ar: 'لا يُختبر عنوان المضيف المحلي في الإنتاج حتى لا يُوجَّه الخادم إلى نفسه. أدخل عنوان https العام لمساحة العمل.' });
  }
  const pinned = deps.pinnedFetchFn ?? pinnedFetch;
  const localFetch: ProbeFetch = deps.fetchFn ?? loopbackFetch;
  /** One probe GET: pinned for a public address; the loopback transport only for a development localhost. Body read only when capped. */
  const get = async (url: string, capped: boolean): Promise<{ status: number; text: string }> => {
    if (!local) {
      const res = await pinned(url, capped ? PROBE_MAX_BODY_BYTES : null);
      return { status: res.status, text: res.body.toString('utf8') };
    }
    const res = await localFetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), headers: { accept: 'application/json, text/html;q=0.5' } });
    try {
      return { status: res.status, text: capped && res.status === 200 ? await readCapped(res) : '' };
    } finally {
      res.destroy?.();
    }
  };
  try {
    const wellKnown = await get(`${u.origin}/.well-known/webauthn`, true);
    if (wellKnown.status >= 300 && wellKnown.status < 400) {
      return probeResult({ ...here, ok: false, reason: 'redirect', http_status: wellKnown.status,
        detail_en: `The address redirects (HTTP ${wellKnown.status}). Passkeys need the final https address itself, without a redirect.`,
        detail_ar: `العنوان يعيد التوجيه (HTTP ${wellKnown.status}). مفاتيح المرور تحتاج عنوان https النهائي نفسه دون إعادة توجيه.` });
    }
    if (wellKnown.status === 200) {
      let origins: unknown = null;
      try { origins = (JSON.parse(wellKnown.text) as { origins?: unknown }).origins; } catch { origins = null; }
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
    const root = await get(baseUrl, false);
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
  } catch (e) {
    if (e instanceof ProbeResolveError && e.resolveError !== 'host not found') {
      return probeResult({ ...here, ok: false, reason: 'private_address',
        detail_en: 'This address resolves to a private or non-public network address, so it was not contacted. Enter the public https address of the workspace.',
        detail_ar: 'هذا العنوان يشير إلى عنوان شبكة خاص أو غير عام، فلم يتم الاتصال به. أدخل عنوان https العام لمساحة العمل.' });
    }
    if (e instanceof Error && e.message.includes('response body larger than')) {
      return probeResult({ ...here, ok: false, reason: 'discovery_invalid', webauthn_discovery: 'invalid',
        detail_en: 'The WebAuthn discovery document is larger than the accepted limit, so it was not read. Check that the workspace is served at this address.',
        detail_ar: 'مستند اكتشاف WebAuthn أكبر من الحد المقبول فلم يُقرأ. تحقق أن مساحة العمل تُقدَّم على هذا العنوان.' });
    }
    if (e instanceof ProbeResolveError) {
      return probeResult({ ...here, ok: false, reason: 'unreachable',
        detail_en: 'The address could not be resolved (DNS). Check the spelling and that the name exists publicly.',
        detail_ar: 'تعذر حلّ العنوان (DNS). تحقق من كتابته ومن وجود الاسم علناً.' });
    }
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
   * second). Settings edit (not view: the caller makes the server request an address), step-up, rate-limited;
   * saves no setting, and every result — success or honest failure — is recorded in the audit log through
   * passkey_test_audit (which repeats the edit check in the database) with no secret.
   */
  async testConnection(auth: AuthContext, raw: unknown): Promise<PasskeyConnectionTestDto> {
    const b = parse(testBody, raw ?? {});
    const wait = await this.limiter.hit(`passkey-test:${auth.user.id}`, SETTING_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const typed = b.base_url === undefined ? undefined : parsePasskeyBaseUrl(b.base_url);
    let result: PasskeyConnectionTestDto;
    if (typed !== undefined) {
      result = await probePasskeyBaseUrl(typed, { nodeEnv: this.config.nodeEnv });
    } else {
      const cur = await this.db.tx.$queryRaw<{ r: { base_url: string | null } }[]>(Prisma.sql`SELECT passkey_state() AS r`);
      result = await probePasskeyBaseUrl(resolvePasskeyBaseUrl(cur[0]!.r.base_url ?? null, this.config.appBaseUrl), { nodeEnv: this.config.nodeEnv });
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT passkey_test_audit(${result.ok}::boolean, ${result.reason}::text,
      ${result.base_url}::text, ${result.http_status}::int, ${result.webauthn_discovery}::text, ${result.detail_en}::text) AS r`);
    return result;
  }

  /**
   * DELETE /settings/passkeys (migration 9634): the whole setting deleted — switch and stored address
   * together, the row itself — so the setting reads as never set (off, no stored address) and the deleted
   * address does not come back. System Admin (repeated in the database door), reason, step-up, If-Match,
   * audited passkeys_delete; deleting when nothing is set is 409. Registered passkeys are kept.
   */
  async deleteSetting(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PasskeySettingDto> {
    const b = parse(deleteBody, raw);
    const etag = parseIfMatch(ifMatch);
    const wait = await this.limiter.hit(`passkey-setting:${auth.user.id}`, SETTING_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: Omit<PasskeySettingDto, 'ready' | 'not_ready_reason' | 'not_ready_detail_en' | 'not_ready_detail_ar' | 'effective_base_url' | 'base_url_source' | 'env_base_url'> }[]>(
      Prisma.sql`SELECT admin_delete_passkeys(${b.reason}::text, ${etag}::int) AS r`);
    return withEffectiveBaseUrl(rows[0]!.r, this.config.appBaseUrl);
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
