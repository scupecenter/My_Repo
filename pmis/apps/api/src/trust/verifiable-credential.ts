import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

/**
 * Verifiable credential slice of trust item 4: only for an external consumer that asks for one.
 * The signed QR label stays the default; a VC is issued from the same minimal facts when the
 * external-consumer setting is on, and verifies offline with its issuer key. Revocation freshness
 * still needs the online status door — the credential says where to ask.
 */
export interface VcSettings { external_consumer_enabled: boolean; issuer_did: string; status_path: string }
export const VC_DEFAULTS: VcSettings = { external_consumer_enabled: false, issuer_did: '', status_path: '/api/v1/qr-labels/verify' };
export function normalizeVcSettings(raw: unknown): VcSettings {
  const out = { ...VC_DEFAULTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.external_consumer_enabled === 'boolean') out.external_consumer_enabled = r.external_consumer_enabled;
  if (typeof r.issuer_did === 'string') out.issuer_did = r.issuer_did.slice(0, 300);
  if (typeof r.status_path === 'string' && r.status_path.startsWith('/')) out.status_path = r.status_path.slice(0, 300);
  return out;
}
const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
};
export interface Credential { v: 1; issuer: string; subject: { family: string; ref: string; code: string }; jti: string; iat: number; status_path: string; signature: string }
export function issueCredential(cfg: VcSettings, privateKeyPem: string, input: { family: string; ref: string; code: string; jti: string }): Credential {
  if (!cfg.external_consumer_enabled) throw new Error('Verifiable credentials are off: no external consumer is configured.');
  if (!cfg.issuer_did) throw new Error('Verifiable credentials need an issuer DID in settings.');
  const body = { v: 1 as const, issuer: cfg.issuer_did, subject: { family: input.family, ref: input.ref, code: input.code }, jti: input.jti, iat: Math.floor(Date.now() / 1000), status_path: cfg.status_path };
  const signature = sign(null, Buffer.from(canonical(body), 'utf8'), createPrivateKey(privateKeyPem)).toString('base64url');
  return { ...body, signature };
}
export function verifyCredential(cred: Credential, publicKeyPem: string): { integrity: 'valid' | 'invalid'; revocation_fresh: false; status_path: string } {
  const { signature, ...body } = cred;
  const ok = ((): boolean => {
    try { return verify(null, Buffer.from(canonical(body), 'utf8'), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64url')); }
    catch { return false; }
  })();
  return { integrity: ok ? 'valid' : 'invalid', revocation_fresh: false, status_path: cred.status_path };
}
