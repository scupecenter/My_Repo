/**
 * Key rotation policy (trust item 6): every actual key is named by purpose, rotated on its own
 * schedule, and never shares fate with another purpose. A revoked key refuses new signatures while
 * old artefacts keep verifying through the verify-only overlap, until the overlap ends.
 */
export type KeyPurpose = 'report_seal' | 'qr_label' | 'excel_template' | 'vendor_update' | 'vendor_license' | 'mobile_signing' | 'file_encryption' | 'context';
/**
 * The purposes with a real message-signing consumer in this system (item 11):
 * compliance-pack report seals, verifiable-credential QR labels and Excel
 * template identities sign through the routed door, so an imposed
 * HSM/KMS/PKCS#11 provider actually signs for them. The remaining registry
 * purposes have no message-signing consumer — vendor_update/vendor_license
 * verify vendor signatures with the vendor public key, mobile_signing is the
 * Android release keystore builds sign with, file_encryption is envelope
 * encryption, and context is the per-transaction database HMAC the database
 * itself verifies — so imposing an external signing provider for them would
 * sign nothing; the settings door refuses it instead of pretending.
 */
export const SIGNING_PURPOSES = ['report_seal', 'qr_label', 'excel_template'] as const;
export type SigningPurpose = (typeof SIGNING_PURPOSES)[number];
export function isSigningPurpose(purpose: string): purpose is SigningPurpose {
  return (SIGNING_PURPOSES as readonly string[]).includes(purpose);
}
export interface KeyRecord {
  purpose: KeyPurpose; kid: string; key_version?: number; status: 'active' | 'verify_only' | 'revoked' | 'compromised';
  created_at: string; expires_at: string | null; verify_until: string | null;
}
export interface RotationSettings { alert_days: number[]; overlap_days: number; freeze_new_on_expiry: boolean }
export const ROTATION_DEFAULTS: RotationSettings = { alert_days: [90, 30, 7], overlap_days: 180, freeze_new_on_expiry: true };

export function normalizeRotationSettings(raw: unknown): RotationSettings {
  const out = { ...ROTATION_DEFAULTS, alert_days: [...ROTATION_DEFAULTS.alert_days] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.alert_days)) {
    const days = r.alert_days.filter((x): x is number => typeof x === 'number' && x > 0 && x <= 3650).map(Math.floor);
    if (days.length) out.alert_days = [...new Set(days)].sort((a, b) => b - a).slice(0, 10);
  }
  if (typeof r.overlap_days === 'number' && Number.isFinite(r.overlap_days)) out.overlap_days = Math.min(3650, Math.max(0, Math.floor(r.overlap_days)));
  if (typeof r.freeze_new_on_expiry === 'boolean') out.freeze_new_on_expiry = r.freeze_new_on_expiry;
  return out;
}
const DAY = 86400000;
export function keyAlerts(keys: KeyRecord[], cfg: RotationSettings, now = new Date()): { purpose: KeyPurpose; kid: string; days_left: number; alert_at: number }[] {
  const out: { purpose: KeyPurpose; kid: string; days_left: number; alert_at: number }[] = [];
  for (const k of keys) {
    if (k.status !== 'active' || !k.expires_at) continue;
    const daysLeft = Math.ceil((Date.parse(k.expires_at) - now.getTime()) / DAY);
    const hit = cfg.alert_days.filter((d) => daysLeft <= d).sort((a, b) => a - b)[0];
    if (hit !== undefined) out.push({ purpose: k.purpose, kid: k.kid, days_left: daysLeft, alert_at: hit });
  }
  return out;
}
/** May this key sign something new? Revoked/compromised/verify-only never; expired freezes when configured. */
export function maySignNew(k: KeyRecord, cfg: RotationSettings, now = new Date()): boolean {
  if (k.status !== 'active') return false;
  if (cfg.freeze_new_on_expiry && k.expires_at && Date.parse(k.expires_at) <= now.getTime()) return false;
  return true;
}
/** May this key still verify an old artefact? Yes through the overlap, never after compromise. */
export function mayVerifyOld(k: KeyRecord, now = new Date()): boolean {
  if (k.status === 'compromised') return false;
  if (k.status === 'revoked') return k.verify_until !== null && Date.parse(k.verify_until) > now.getTime();
  if (k.status === 'verify_only') return k.verify_until === null || Date.parse(k.verify_until) > now.getTime();
  return true;
}
/** Rotating one purpose touches no other purpose: the registry proves it. */
export function rotatePurpose(keys: KeyRecord[], purpose: KeyPurpose, next: KeyRecord, cfg: RotationSettings, now = new Date()): KeyRecord[] {
  // key_version is monotonic per purpose: a supplied version at or below the
  // current maximum is raised to maximum+1, never reused for a new key.
  const maxVersion = keys.filter((k) => k.purpose === purpose)
    .reduce((m, k) => Math.max(m, k.key_version ?? 1), 0);
  const keyVersion = Math.max(next.key_version ?? 0, maxVersion + 1);
  return keys.map((k) => (k.purpose === purpose && k.status === 'active'
    ? { ...k, status: 'verify_only' as const, verify_until: new Date(now.getTime() + cfg.overlap_days * DAY).toISOString() }
    : k)).concat([{ ...next, purpose, key_version: keyVersion, status: 'active' }]);
}
