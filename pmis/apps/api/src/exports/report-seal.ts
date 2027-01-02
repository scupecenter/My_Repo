import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
const readEnvWithFallback = (a: string, b: string): string | undefined => process.env[a] ?? process.env[b];

/**
 * Issued-report seal (trust item 15): the snapshot, its numbers and the issue time are frozen under
 * a SHA-256 digest and an HMAC signature (purpose-separated key SHAM_REPORT_SEAL_KEY, else HKDF from
 * the server context key; old keys verify-only, revoked key ids refuse). The verify link carries the
 * seal id + digest + signature; changing one number in the snapshot breaks the digest, and revoking
 * the seal shows on the verify door instead of the report quietly staying "valid".
 */
export interface ReportSealSettings {
  enabled: boolean; required: boolean; public_verify: boolean; ttl_days: number;
  per_report: Record<string, { enabled?: boolean; required?: boolean; public_verify?: boolean; ttl_days?: number }>;
  revoked_kids: string[];
}
export const REPORT_SEAL_DEFAULTS: ReportSealSettings = {
  enabled: true, required: false, public_verify: false, ttl_days: 0, per_report: {}, revoked_kids: [],
};
export function normalizeReportSealSettings(raw: unknown): ReportSealSettings {
  const out: ReportSealSettings = JSON.parse(JSON.stringify(REPORT_SEAL_DEFAULTS)) as ReportSealSettings;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const k of ['enabled', 'required', 'public_verify'] as const) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  if (typeof r.ttl_days === 'number' && Number.isFinite(r.ttl_days)) out.ttl_days = Math.min(3650, Math.max(0, Math.floor(r.ttl_days)));
  if (Array.isArray(r.revoked_kids)) out.revoked_kids = r.revoked_kids.filter((x): x is string => typeof x === 'string').slice(0, 100);
  if (r.per_report && typeof r.per_report === 'object' && !Array.isArray(r.per_report)) {
    for (const [key, v] of Object.entries(r.per_report as Record<string, unknown>).slice(0, 200)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const s = v as Record<string, unknown>; const d: ReportSealSettings['per_report'][string] = {};
      for (const k of ['enabled', 'required', 'public_verify'] as const) if (typeof s[k] === 'boolean') d[k] = s[k] as boolean;
      if (typeof s.ttl_days === 'number' && Number.isFinite(s.ttl_days)) d.ttl_days = Math.min(3650, Math.max(0, Math.floor(s.ttl_days)));
      out.per_report[key.slice(0, 80)] = d;
    }
  }
  return out;
}
export function sealPolicyFor(cfg: ReportSealSettings, reportKey: string) {
  const p = cfg.per_report[reportKey] ?? {};
  return {
    enabled: cfg.enabled && (p.enabled ?? true),
    required: p.required ?? cfg.required,
    public_verify: p.public_verify ?? cfg.public_verify,
    ttl_days: p.ttl_days ?? cfg.ttl_days,
  };
}
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}
/** Every numeric leaf of the snapshot, by path: the numbers the seal freezes. */
export function snapshotNumbers(snapshot: unknown, prefix = '', out: Record<string, number> = {}): Record<string, number> {
  if (typeof snapshot === 'number' && Number.isFinite(snapshot)) { out[prefix || '$'] = snapshot; return out; }
  if (Array.isArray(snapshot)) { snapshot.forEach((v, i) => snapshotNumbers(v, `${prefix}[${i}]`, out)); return out; }
  if (snapshot && typeof snapshot === 'object') {
    for (const [k, v] of Object.entries(snapshot as Record<string, unknown>)) snapshotNumbers(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}
interface KeyEntry { id: string; key: Buffer }
const derive = (secret: string): Buffer => Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'report-issue-seal', 'hmac-sha256-v1', 32));
const keyId = (key: Buffer): string => createHash('sha256').update(key).digest('hex').slice(0, 12);
let configuredSecret: string | undefined;
export function configureReportSealSecret(secret: string | undefined): void {
  configuredSecret = secret && secret.trim() !== '' ? secret.trim() : undefined;
}
function serverSecret(): string {
  if (configuredSecret) return configuredSecret;
  const ctx = readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY');
  if (ctx && ctx.trim() !== '') return ctx.trim();
  throw new Error('Report seal needs SHAM_REPORT_SEAL_KEY or the server context key');
}
function keys(): { current: KeyEntry; verifyOnly: KeyEntry[] } {
  const dedicated = readEnvWithFallback('SHAM_REPORT_SEAL_KEY', 'PMIS_REPORT_SEAL_KEY');
  const cur = derive(dedicated && dedicated.trim() !== '' ? dedicated.trim() : serverSecret());
  const olds = (readEnvWithFallback('SHAM_REPORT_SEAL_OLD_KEYS', 'PMIS_REPORT_SEAL_OLD_KEYS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (dedicated && dedicated.trim() !== '') olds.push(serverSecret());
  const verifyOnly = olds.map((s) => { const k = derive(s); return { id: keyId(k), key: k }; })
    .filter((e, i, a) => e.id !== keyId(cur) && a.findIndex((x) => x.id === e.id) === i);
  return { current: { id: keyId(cur), key: cur }, verifyOnly };
}
export interface SealedReport { digest: string; numbers: Record<string, number>; kid: string; signature: string; issued_at: string }
export function sealReport(input: { reportKey: string; snapshot: unknown; issuedAt?: Date }): SealedReport {
  const issued = input.issuedAt ?? new Date();
  const numbers = snapshotNumbers(input.snapshot);
  const frozen = { report_key: input.reportKey, snapshot: input.snapshot ?? {}, numbers, issued_at: issued.toISOString() };
  const digest = createHash('sha256').update(canonicalJson(frozen), 'utf8').digest('hex');
  const { current } = keys();
  const signature = createHmac('sha256', current.key).update(`report-seal1.${digest}`, 'utf8').digest('base64url');
  return { digest, numbers, kid: current.id, signature, issued_at: issued.toISOString() };
}
export type SealVerdict = 'valid' | 'tampered' | 'bad_signature' | 'revoked_key';
export function verifySealedReport(
  input: { reportKey: string; snapshot: unknown; issuedAt: string; digest: string; kid: string; signature: string },
  opts: { revokedKids?: string[] } = {},
): SealVerdict {
  if ((opts.revokedKids ?? []).includes(input.kid)) return 'revoked_key';
  const frozen = { report_key: input.reportKey, snapshot: input.snapshot ?? {}, numbers: snapshotNumbers(input.snapshot), issued_at: input.issuedAt };
  const digest = createHash('sha256').update(canonicalJson(frozen), 'utf8').digest('hex');
  if (digest !== input.digest) return 'tampered';
  const { current, verifyOnly } = keys();
  const entry = [current, ...verifyOnly].find((e) => e.id === input.kid);
  if (!entry) return 'bad_signature';
  const given = Buffer.from(input.signature, 'base64url');
  const expected = createHmac('sha256', entry.key).update(`report-seal1.${digest}`, 'utf8').digest();
  return given.length === expected.length && timingSafeEqual(given, expected) ? 'valid' : 'bad_signature';
}
export const sealVerifyPath = (sealId: string): string => `/api/v1/exports/seal/verify?seal=${encodeURIComponent(sealId)}`;
