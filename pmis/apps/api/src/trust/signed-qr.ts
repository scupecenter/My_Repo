import { createHash, createHmac, hkdfSync, randomUUID, timingSafeEqual } from 'node:crypto';
const readEnvWithFallback = (a: string, b: string): string | undefined => process.env[a] ?? process.env[b];

/**
 * Signed minimal QR labels (trust item 19, families: register records, warehouse, library forms,
 * field/site-sign). The printed code carries only family + reference + code + issue/expiry + jti,
 * HMAC-SHA256 signed with a purpose-separated key (SHAM_QR_SIGNING_KEY, else HKDF from the server
 * context key; old keys verify-only for rotation, revoked key ids refuse even a valid signature).
 * Offline, a scan proves integrity only: revocation freshness needs the online verify door, and
 * the verdict says so instead of pretending a printed code can know it was revoked.
 */
export const QR_FAMILIES = ['register_record', 'warehouse_item', 'warehouse_serial', 'library_form', 'site_sign', 'asset', 'document'] as const;
export type QrFamily = (typeof QR_FAMILIES)[number];
export type QrLabelStatus = 'active' | 'revoked' | 'superseded' | 'expired';

export interface QrPayload { v: 1; fam: QrFamily; ref: string; code: string; jti: string; iat: number; exp: number | null; kid: string }
export interface QrFamilySettings { enabled: boolean; ttl_days: number; public_verify: boolean; require_signed_scan: boolean }
export interface QrTrustSettings { enabled: boolean; families: Record<string, QrFamilySettings>; revoked_kids: string[] }

export const QR_TRUST_DEFAULTS: QrTrustSettings = {
  enabled: true,
  families: Object.fromEntries(QR_FAMILIES.map((f) => [f, { enabled: true, ttl_days: 0, public_verify: false, require_signed_scan: false }])),
  revoked_kids: [],
};

export function normalizeQrTrustSettings(raw: unknown): QrTrustSettings {
  const out: QrTrustSettings = JSON.parse(JSON.stringify(QR_TRUST_DEFAULTS)) as QrTrustSettings;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === 'boolean') out.enabled = r.enabled;
  if (Array.isArray(r.revoked_kids)) out.revoked_kids = r.revoked_kids.filter((x): x is string => typeof x === 'string').slice(0, 100);
  const fams = r.families;
  if (fams && typeof fams === 'object' && !Array.isArray(fams)) {
    for (const f of QR_FAMILIES) {
      const v = (fams as Record<string, unknown>)[f];
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const s = v as Record<string, unknown>; const d = out.families[f]!;
      if (typeof s.enabled === 'boolean') d.enabled = s.enabled;
      if (typeof s.public_verify === 'boolean') d.public_verify = s.public_verify;
      if (typeof s.require_signed_scan === 'boolean') d.require_signed_scan = s.require_signed_scan;
      if (typeof s.ttl_days === 'number' && Number.isFinite(s.ttl_days)) d.ttl_days = Math.min(3650, Math.max(0, Math.floor(s.ttl_days)));
    }
  }
  return out;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

interface KeyEntry { id: string; key: Buffer }
const derive = (secret: string): Buffer => Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'signed-qr-label', 'hmac-sha256-v1', 32));
const keyId = (key: Buffer): string => createHash('sha256').update(key).digest('hex').slice(0, 12);
let configuredSecret: string | undefined;
export function configureQrSigningSecret(secret: string | undefined): void {
  configuredSecret = secret && secret.trim() !== '' ? secret.trim() : undefined;
}
function serverSecret(): string {
  if (configuredSecret) return configuredSecret;
  const ctx = readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY');
  if (ctx && ctx.trim() !== '') return ctx.trim();
  throw new Error('QR signing needs SHAM_QR_SIGNING_KEY or the server context key');
}
function keys(): { current: KeyEntry; verifyOnly: KeyEntry[] } {
  const dedicated = readEnvWithFallback('SHAM_QR_SIGNING_KEY', 'PMIS_QR_SIGNING_KEY');
  const currentSecret = dedicated && dedicated.trim() !== '' ? dedicated.trim() : serverSecret();
  const cur = derive(currentSecret);
  const olds = (readEnvWithFallback('SHAM_QR_SIGNING_OLD_KEYS', 'PMIS_QR_SIGNING_OLD_KEYS') ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (dedicated && dedicated.trim() !== '') olds.push(serverSecret());
  const verifyOnly = olds.map((s) => { const k = derive(s); return { id: keyId(k), key: k }; })
    .filter((e, i, a) => e.id !== keyId(cur) && a.findIndex((x) => x.id === e.id) === i);
  return { current: { id: keyId(cur), key: cur }, verifyOnly };
}
const b64u = (b: Buffer | string): string => Buffer.from(b).toString('base64url');
const sign = (key: Buffer, body: string): Buffer => createHmac('sha256', key).update(`qr1.${body}`, 'utf8').digest();

export function issueQrToken(input: { family: QrFamily; ref: string; code: string; ttlDays?: number; jti?: string; now?: Date }): { token: string; payload: QrPayload } {
  const now = input.now ?? new Date();
  const { current } = keys();
  const payload: QrPayload = {
    v: 1, fam: input.family, ref: String(input.ref).slice(0, 200), code: String(input.code).slice(0, 120),
    jti: input.jti ?? randomUUID(), iat: Math.floor(now.getTime() / 1000),
    exp: input.ttlDays && input.ttlDays > 0 ? Math.floor(now.getTime() / 1000) + input.ttlDays * 86400 : null,
    kid: current.id,
  };
  const body = b64u(canonicalJson(payload));
  return { token: `qr1.${body}.${b64u(sign(current.key, body))}`, payload };
}

export interface QrVerdict {
  integrity: 'valid' | 'invalid' | 'expired' | 'revoked_key' | 'malformed';
  payload: QrPayload | null;
  /** Offline integrity never proves current status; the online door sets this true. */
  revocation_fresh: boolean;
  status: QrLabelStatus | 'unknown_offline';
}
export function verifyQrTokenOffline(token: string, opts: { revokedKids?: string[]; now?: Date } = {}): QrVerdict {
  const bad = (integrity: QrVerdict['integrity']): QrVerdict => ({ integrity, payload: null, revocation_fresh: false, status: 'unknown_offline' });
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'qr1') return bad('malformed');
  let payload: QrPayload;
  try { payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as QrPayload; } catch { return bad('malformed'); }
  if (payload.v !== 1 || !QR_FAMILIES.includes(payload.fam) || typeof payload.ref !== 'string' || typeof payload.jti !== 'string') return bad('malformed');
  if ((opts.revokedKids ?? []).includes(payload.kid)) return { integrity: 'revoked_key', payload, revocation_fresh: false, status: 'unknown_offline' };
  const { current, verifyOnly } = keys();
  const entry = [current, ...verifyOnly].find((e) => e.id === payload.kid);
  if (!entry) return bad('invalid');
  const given = Buffer.from(parts[2]!, 'base64url');
  const expected = sign(entry.key, parts[1]!);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return bad('invalid');
  const nowS = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  if (payload.exp !== null && payload.exp <= nowS) return { integrity: 'expired', payload, revocation_fresh: false, status: 'expired' };
  return { integrity: 'valid', payload, revocation_fresh: false, status: 'unknown_offline' };
}
/** The verify address a scan opens; minimal data rides in the token, status comes from the server. */
export const qrVerifyPath = (token: string): string => `/api/v1/qr-labels/verify?token=${encodeURIComponent(token)}`;
