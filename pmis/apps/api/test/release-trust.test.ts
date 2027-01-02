import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  assertTrustBundleForBoot, parseTrustBundle, publicKeyFingerprint, trustBundleWord,
  verifyReleaseManifest, type ReleaseManifest, type TrustBundle,
} from '../src/common/release-trust';

// ARC-21 (decision 806): throwaway test keys only; no vendor key exists here.
function fixture(status: 'active' | 'retired' | 'revoked' = 'active', window = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const bundle: TrustBundle = parseTrustBundle({
    bundle_version: 3,
    keys: [{ key_id: 'vendor-2026', public_key_pem: pem, status,
      not_before: '2026-01-01T00:00:00Z', expires_at: '2027-01-01T00:00:00Z', ...window }],
  });
  const manifest: ReleaseManifest = {
    package_ref: 'release.tar.gz', to_version: '2.0.0', artifact_sha256: 'a'.repeat(64),
    signing_key_id: 'vendor-2026', signing_key_fingerprint: publicKeyFingerprint(pem),
    trust_bundle_version: 3, commit: 'b'.repeat(40),
  };
  const bytes = Buffer.from(JSON.stringify(manifest));
  const signature = sign(null, bytes, privateKey);
  const base = { bundle, manifest, manifestBytes: bytes, signature,
    installedVersion: '1.0.0', installedBundleVersion: 3, production: true,
    now: new Date('2026-06-01T00:00:00Z') };
  return { bundle, manifest, bytes, signature, privateKey, base };
}

describe('ARC-21 trust bundle', () => {
  it('accepts a correctly signed package offline', () => {
    const f = fixture();
    expect(verifyReleaseManifest(f.base)).toEqual({ ok: true, key_id: 'vendor-2026' });
  });
  it('refuses forged, unsigned, revoked, retired and expired', () => {
    const f = fixture();
    expect(verifyReleaseManifest({ ...f.base, manifestBytes: Buffer.from('{}') })).toMatchObject({ ok: false, code: 'FORGED_SIGNATURE' });
    expect(verifyReleaseManifest({ ...f.base, signature: null })).toMatchObject({ ok: false, code: 'UNSIGNED' });
    expect(verifyReleaseManifest(fixture('revoked').base)).toMatchObject({ ok: false, code: 'REVOKED_KEY' });
    expect(verifyReleaseManifest(fixture('retired').base)).toMatchObject({ ok: false, code: 'RETIRED_KEY' });
    expect(verifyReleaseManifest(fixture('active', { expires_at: '2026-02-01T00:00:00Z' }).base)).toMatchObject({ ok: false, code: 'EXPIRED_KEY' });
    expect(verifyReleaseManifest(fixture('active', { not_before: '2026-12-01T00:00:00Z' }).base)).toMatchObject({ ok: false, code: 'KEY_NOT_YET_VALID' });
  });
  it('refuses rollback of package and bundle', () => {
    const f = fixture();
    expect(verifyReleaseManifest({ ...f.base, installedVersion: '2.0.0' })).toMatchObject({ ok: false, code: 'ROLLBACK' });
    expect(verifyReleaseManifest({ ...f.base, installedBundleVersion: 4 })).toMatchObject({ ok: false, code: 'BUNDLE_ROLLBACK' });
  });
  it('empty bundle boots degraded but packages still fail closed', () => {
    const empty = parseTrustBundle({ bundle_version: 0, keys: [] });
    expect(() => assertTrustBundleForBoot(empty, { production: true })).not.toThrow();
    expect(() => assertTrustBundleForBoot(null, { production: true })).not.toThrow();
    expect(trustBundleWord(empty)).toBe('missing');
    expect(trustBundleWord(null)).toBe('missing');
    const f = fixture();
    expect(verifyReleaseManifest({ ...f.base, bundle: empty })).toMatchObject({ ok: false, code: 'EMPTY_BUNDLE' });
    expect(verifyReleaseManifest({ ...f.base, signature: null })).toMatchObject({ ok: false, code: 'UNSIGNED' });
    expect(trustBundleWord(f.bundle, { now: new Date('2026-06-01T00:00:00Z') })).toBe('ok');
    expect(() => assertTrustBundleForBoot(f.bundle, { production: true, now: new Date('2026-06-01T00:00:00Z') })).not.toThrow();
  });
  it('rejects malformed bundles and non-Ed25519 keys', () => {
    expect(() => parseTrustBundle({ bundle_version: 1, keys: [{ key_id: 'x', public_key_pem: 'REPLACE', status: 'active', not_before: '2026-01-01T00:00:00Z', expires_at: '2027-01-01T00:00:00Z' }] })).toThrow();
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(() => parseTrustBundle({ bundle_version: 1, keys: [{ key_id: 'x', public_key_pem: pem, status: 'active', not_before: '2026-01-01T00:00:00Z', expires_at: '2027-01-01T00:00:00Z' }] })).toThrow(/not Ed25519/);
  });
});

/** Platform contract B16 (docs/reference/platform-contracts.md): every refusal code of
 * verifyReleaseManifest, the offline installed-copy surface. Throwaway keys only. */
describe('verifyReleaseManifest platform contract verdicts', () => {
  it('refuses a short signature, a too-old bundle and a from-version mismatch', () => {
    const f = fixture();
    expect(verifyReleaseManifest({ ...f.base, signature: Buffer.alloc(32) }))
      .toMatchObject({ ok: false, code: 'UNSIGNED' });
    expect(verifyReleaseManifest({
      ...f.base, manifest: { ...f.manifest, trust_bundle_version: 4 },
    })).toMatchObject({ ok: false, code: 'BUNDLE_TOO_OLD' });
    expect(verifyReleaseManifest({
      ...f.base, manifest: { ...f.manifest, from_version: '0.9.0' },
    })).toMatchObject({ ok: false, code: 'FROM_VERSION_MISMATCH' });
    expect(verifyReleaseManifest({
      ...f.base, manifest: { ...f.manifest, from_version: '1.0.0' },
    })).toEqual({ ok: true, key_id: 'vendor-2026' });
  });

  it('refuses unknown key ids, fingerprint mismatch and REPLACE placeholder keys', () => {
    const f = fixture();
    expect(verifyReleaseManifest({
      ...f.base, manifest: { ...f.manifest, signing_key_id: 'vendor-1999' },
    })).toMatchObject({ ok: false, code: 'WRONG_KEY' });
    expect(verifyReleaseManifest({
      ...f.base, manifest: { ...f.manifest, signing_key_fingerprint: '0'.repeat(64) },
    })).toMatchObject({ ok: false, code: 'WRONG_KEY' });
    const placeholder: TrustBundle = {
      bundle_version: 3,
      keys: [{
        key_id: 'vendor-2026', status: 'active',
        public_key_pem: '-----BEGIN PUBLIC KEY-----\nREPLACE\n-----END PUBLIC KEY-----',
        not_before: '2026-01-01T00:00:00Z', expires_at: '2027-01-01T00:00:00Z',
      }],
    };
    expect(verifyReleaseManifest({ ...f.base, bundle: placeholder }))
      .toMatchObject({ ok: false, code: 'PLACEHOLDER_KEY' });
  });

  it('empty bundle is fail-closed in production; the dev bypass is explicit and non-production only', () => {
    const f = fixture();
    expect(verifyReleaseManifest({ ...f.base, bundle: null }))
      .toMatchObject({ ok: false, code: 'EMPTY_BUNDLE' });
    expect(verifyReleaseManifest({ ...f.base, bundle: null, allowReplaceDev: true }))
      .toMatchObject({ ok: false, code: 'EMPTY_BUNDLE' });
    expect(verifyReleaseManifest({
      ...f.base, bundle: null, production: false, allowReplaceDev: true,
    })).toMatchObject({ ok: false, code: 'REPLACE_DEV' });
  });

  it('version comparison: equal version is rollback, v-prefix and patch upgrades pass', () => {
    const f = fixture();
    expect(verifyReleaseManifest({ ...f.base, installedVersion: 'v2.0.0' }))
      .toMatchObject({ ok: false, code: 'ROLLBACK' });
    expect(verifyReleaseManifest({ ...f.base, installedVersion: '1.9.9' }))
      .toEqual({ ok: true, key_id: 'vendor-2026' });
  });
});
