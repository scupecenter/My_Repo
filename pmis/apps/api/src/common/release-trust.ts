import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';

/** ARC-21 (Master decision 806): offline release trust bundle.
 * The vendor signing private key exists only in the vendor offline vault:
 * never in CI, never on a customer host, never in the database. A customer
 * installation carries only this public bundle (trust-bundle.json):
 * Ed25519 public keys with key_id, status active|retired|revoked and a
 * not_before/expires_at window. Verification is fully offline and
 * fail-closed for packages: an empty bundle, a REPLACE placeholder, a
 * revoked/expired/not-yet-valid key, a forged signature or a rollback
 * (older package or older bundle) is refused. Boot is not tied to the
 * vendor key: the API starts and reports the trust state as degraded,
 * while update packages and vendor-signed files remain refused. */
type TrustKeyStatus = 'active' | 'retired' | 'revoked';
interface TrustBundleKey {
  key_id: string;
  public_key_pem: string;
  status: TrustKeyStatus;
  not_before: string;
  expires_at: string;
}
export interface TrustBundle { bundle_version: number; keys: TrustBundleKey[] }
export interface ReleaseManifest {
  package_ref: string;
  from_version?: string;
  to_version: string;
  artifact_sha256: string;
  signing_key_id: string;
  signing_key_fingerprint: string;
  trust_bundle_version: number;
  commit: string;
}
export type TrustVerdict = { ok: true; key_id: string } | { ok: false; code: string; reason: string };
const fail = (code: string, reason: string): TrustVerdict => ({ ok: false, code, reason });

export function publicKeyFingerprint(pem: string): string {
  const der = createPublicKey(pem).export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex');
}

export function parseTrustBundle(raw: unknown): TrustBundle {
  if (!raw || typeof raw !== 'object') throw new Error('trust bundle is not an object');
  const b = raw as Record<string, unknown>;
  if (!Number.isInteger(b.bundle_version) || (b.bundle_version as number) < 0) throw new Error('trust bundle_version must be a non-negative integer');
  if (!Array.isArray(b.keys)) throw new Error('trust bundle keys must be an array');
  const keys = b.keys.map((k) => {
    const e = k as Record<string, unknown>;
    if (typeof e.key_id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(e.key_id)) throw new Error('trust bundle key_id is invalid');
    if (typeof e.public_key_pem !== 'string' || !e.public_key_pem.includes('BEGIN PUBLIC KEY')) throw new Error(`trust bundle key ${e.key_id} has no public key PEM`);
    if (!['active', 'retired', 'revoked'].includes(e.status as string)) throw new Error(`trust bundle key ${e.key_id} status must be active|retired|revoked`);
    for (const f of ['not_before', 'expires_at'] as const) {
      if (typeof e[f] !== 'string' || Number.isNaN(Date.parse(e[f] as string))) throw new Error(`trust bundle key ${e.key_id} ${f} must be an ISO date`);
    }
    if (Date.parse(e.not_before as string) >= Date.parse(e.expires_at as string)) throw new Error(`trust bundle key ${e.key_id} window is empty`);
    // Ed25519 only: any other algorithm is refused, never negotiated down.
    if (createPublicKey(e.public_key_pem).asymmetricKeyType !== 'ed25519') throw new Error(`trust bundle key ${e.key_id} is not Ed25519`);
    return e as unknown as TrustBundleKey;
  });
  if (new Set(keys.map((k) => k.key_id)).size !== keys.length) throw new Error('trust bundle key_id values must be unique');
  return { bundle_version: b.bundle_version as number, keys };
}

export type TrustBundleWord = 'ok' | 'missing';

/** One health word for the vendor trust bundle. Missing covers absent,
 * empty, REPLACE, revoked, retired, not-yet-valid and expired bundles. */
export function trustBundleWord(
  bundle: TrustBundle | null,
  opts: { now?: Date } = {},
): TrustBundleWord {
  const now = opts.now ?? new Date();
  const usable = bundle !== null && bundle.keys.some((k) => k.status === 'active'
    && Date.parse(k.not_before) <= now.getTime() && now.getTime() < Date.parse(k.expires_at)
    && !k.public_key_pem.includes('REPLACE'));
  return usable ? 'ok' : 'missing';
}

/** Boot is deliberately not tied to the vendor key (RUN-01): a missing or
 * empty bundle degrades System health and refuses packages, but it must
 * never stop an installed API from starting after an upgrade. */
export function assertTrustBundleForBoot(
  _bundle: TrustBundle | null,
  _opts: { production: boolean; allowReplaceDev?: boolean; now?: Date },
): void {}

function versionCmp(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('-')[0]!.split('.').map(Number);
  const pb = b.replace(/^v/, '').split('-')[0]!.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** Platform contract (docs/reference/platform-contracts.md): verify a signed
 * release/update manifest fully offline against the public bundle. The vendor
 * private key stays in the vendor vault (tools/vendor/sign-release.sh); the
 * installed copy carries public keys only. `manifestBytes` are the exact signed bytes; `signature` is the raw
 * 64-byte Ed25519 signature (the same bytes Cosign verify-blob and Minisign
 * consume in their encodings, emitted by sign-release.sh). */
export function verifyReleaseManifest(input: {
  bundle: TrustBundle | null;
  manifest: ReleaseManifest;
  manifestBytes: Buffer;
  signature: Buffer | null;
  installedVersion: string;
  installedBundleVersion: number;
  production: boolean;
  allowReplaceDev?: boolean;
  now?: Date;
}): TrustVerdict {
  const now = input.now ?? new Date();
  if (!input.signature || input.signature.length !== 64) return fail('UNSIGNED', 'unsigned package refused: a raw 64-byte Ed25519 signature is required');
  if (!input.bundle || input.bundle.keys.length === 0) {
    if (!input.production && input.allowReplaceDev === true) return fail('REPLACE_DEV', 'empty trust bundle: development/test explicit-flag bypass only, never an install');
    return fail('EMPTY_BUNDLE', 'empty trust bundle refused (fail-closed)');
  }
  if (input.bundle.bundle_version < input.installedBundleVersion) return fail('BUNDLE_ROLLBACK', 'trust bundle is older than the installed bundle (anti-rollback)');
  if (input.manifest.trust_bundle_version > input.bundle.bundle_version) return fail('BUNDLE_TOO_OLD', 'package needs a newer trust bundle than this installation carries');
  if (versionCmp(input.manifest.to_version, input.installedVersion) <= 0) return fail('ROLLBACK', 'package version is not newer than the installed version (anti-rollback)');
  if (input.manifest.from_version && versionCmp(input.manifest.from_version, input.installedVersion) !== 0) {
    return fail('FROM_VERSION_MISMATCH', 'package upgrades from a different installed version');
  }
  const key = input.bundle.keys.find((k) => k.key_id === input.manifest.signing_key_id);
  if (!key) return fail('WRONG_KEY', 'signing key_id is not in the trust bundle');
  if (key.public_key_pem.includes('REPLACE')) return fail('PLACEHOLDER_KEY', 'REPLACE placeholder key refused');
  if (key.status === 'revoked') return fail('REVOKED_KEY', 'signing key is revoked');
  if (key.status !== 'active') return fail('RETIRED_KEY', 'signing key is retired; new packages must use an active key');
  if (now.getTime() < Date.parse(key.not_before)) return fail('KEY_NOT_YET_VALID', 'signing key is not yet valid');
  if (now.getTime() >= Date.parse(key.expires_at)) return fail('EXPIRED_KEY', 'signing key is expired');
  if (publicKeyFingerprint(key.public_key_pem) !== input.manifest.signing_key_fingerprint.toLowerCase()) {
    return fail('WRONG_KEY', 'manifest fingerprint does not match the bundle key');
  }
  const ok = cryptoVerify(null, input.manifestBytes, createPublicKey(key.public_key_pem), input.signature);
  return ok ? { ok: true, key_id: key.key_id } : fail('FORGED_SIGNATURE', 'Ed25519 signature does not verify over the manifest');
}
