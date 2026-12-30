import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';
import { publicKeyFingerprint, type TrustBundle } from '../common/release-trust';

/**
 * On-Prem Pull Updater verification core (items 118-123, migration 9703).
 * The same canonical-JSON + Ed25519 + SHA-256 + anti-rollback rules the host
 * service (tools/updater/updater.mjs) enforces, applied in the API when a
 * customer admin imports an air-gapped bundle or approves a version, so a
 * forged/unsigned/older package is refused at both doors. Pure functions.
 */
export interface UpdateManifest {
  version: string; released_at: string; package_url?: string;
  package_sha256: string; package_size: number;
  min_node?: string; min_postgres?: string; min_free_bytes?: number;
  sequence?: number; channel?: string; package_file?: string;
  migrations?: { phase: 'expand' | 'migrate' | 'contract'; file: string; sha256: string }[];
  signature?: string; [k: string]: unknown;
}

export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) as string;
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

export function compareVersions(a: string, b: string): number {
  const pa = String(a).split(/[.-]/); const pb = String(b).split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0'; const y = pb[i] ?? '0';
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : null; const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) return nx < ny ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function verifyManifest(manifest: UpdateManifest, publicKeyPem: string, bundle?: TrustBundle | null): UpdateManifest {
  // ARC-21 decision 806: when a public trust bundle is installed, the
  // signing key must be its currently active, unexpired, unrevoked entry;
  // a retired/revoked/expired key refuses even a well-formed signature.
  if (bundle) {
    if (bundle.keys.length === 0) throw new Error('trust bundle is empty: refused (fail-closed)');
    const fp = publicKeyFingerprint(publicKeyPem);
    const entry = bundle.keys.find((k) => !k.public_key_pem.includes('REPLACE') && publicKeyFingerprint(k.public_key_pem) === fp);
    if (!entry) throw new Error('signing key is not in the trust bundle: refused');
    if (entry.status !== 'active') throw new Error(`signing key ${entry.key_id} is ${entry.status}: refused`);
    const now = Date.now();
    if (now < Date.parse(entry.not_before) || now >= Date.parse(entry.expires_at)) {
      throw new Error(`signing key ${entry.key_id} is outside its validity window: refused`);
    }
  }
  if (!manifest || typeof manifest !== 'object') throw new Error('manifest is not an object');
  if (!/^\d+\.\d+\.\d+([.-][0-9A-Za-z.-]+)?$/.test(String(manifest.version ?? ''))) throw new Error('manifest version is not a dotted version');
  if (!/^[0-9a-f]{64}$/.test(String(manifest.package_sha256 ?? ''))) throw new Error('manifest package_sha256 is not a SHA-256 hex digest');
  if (!Number.isSafeInteger(manifest.package_size) || manifest.package_size <= 0) throw new Error('manifest package_size must be a positive integer');
  if (!manifest.signature) throw new Error('manifest is unsigned: refused');
  if (!publicKeyPem) throw new Error('no updater signing public key is configured (updater.signing_public_key): refused');
  const { signature, ...unsigned } = manifest;
  let ok: boolean;
  try { ok = cryptoVerify(null, Buffer.from(canonical(unsigned), 'utf8'), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64')); } catch { ok = false; }
  if (!ok) throw new Error('manifest signature does not verify (forged or wrong key): refused');
  return manifest;
}

export function verifyPackage(manifest: UpdateManifest, pkg: Buffer): void {
  if (pkg.length !== manifest.package_size) throw new Error('package size does not match the signed manifest: refused');
  if (createHash('sha256').update(pkg).digest('hex') !== manifest.package_sha256) throw new Error('package SHA-256 does not match the signed manifest: refused');
}

export function assertNotRollback(manifest: UpdateManifest, currentVersion: string, allowDowngradeOverride = false, currentSequence = 0, channel: string | null = null): void {
  if (manifest.channel && channel && manifest.channel !== channel) {
    throw new Error(`manifest channel ${manifest.channel} does not match the configured channel ${channel}: refused`);
  }
  if (manifest.sequence !== undefined && currentSequence > 0 && manifest.sequence <= currentSequence && !allowDowngradeOverride) {
    throw new Error(`manifest sequence ${manifest.sequence} is not greater than the installed sequence ${currentSequence}: anti-rollback refused`);
  }
  if (!currentVersion) return;
  const cmp = compareVersions(manifest.version, currentVersion);
  if (cmp > 0 || allowDowngradeOverride) return;
  throw new Error(cmp === 0 ? `version ${manifest.version} is already installed` : `version ${manifest.version} is older than the installed ${currentVersion}: anti-rollback refused`);
}

/** Constant-time check of the host report token against its stored SHA-256 hash. */
export function reportTokenMatches(token: string, storedHash: string): boolean {
  if (!token || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  const a = Buffer.from(createHash('sha256').update(token).digest('hex'));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Settings the host service may claim (folded from #4409 host claim): screen values only, never the report token hash. */
const HOST_CLAIM_KEYS = [
  'updater.mode', 'updater.feed_url', 'updater.maintenance_window', 'updater.require_backup',
  'updater.allow_airgapped_import', 'updater.signing_public_key', 'updater.channel',
  'updater.auto_rollback', 'updater.health_url', 'updater.approved_version', 'updater.current_version',
] as const;
export function hostClaimSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of HOST_CLAIM_KEYS) if (k in settings) out[k.replace('updater.', '')] = settings[k];
  return out;
}

/** Destructive SQL is refused outside the contract phase (expand/migrate stay backward compatible). */
export function assertNonDestructive(sql: string, phase: string): void {
  if (phase === 'contract') return;
  const destructive = [
    /\bDROP\s+(TABLE|COLUMN|DATABASE|SCHEMA|INDEX|TYPE|FUNCTION)\b/i,
    /\bTRUNCATE\b/i,
    /\bDELETE\s+FROM\b(?![\s\S]*\bWHERE\b)/i,
    /\bALTER\s+TABLE\b[\s\S]*\bDROP\b/i,
  ];
  for (const re of destructive) {
    if (re.test(sql)) throw new Error(`${phase} migration contains a destructive statement; destructive work belongs in the contract phase after /health`);
  }
}
