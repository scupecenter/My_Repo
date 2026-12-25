import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertNonDestructive, assertNotRollback, canonical, compareVersions, hostClaimSettings, reportTokenMatches, verifyManifest, verifyPackage } from '../src/settings/updater-core';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' }) as string;
const pkg = Buffer.from('pkg-v2');
function manifest(over: Record<string, unknown> = {}) {
  const m: Record<string, unknown> = { version: '2.0.0', released_at: '2026-12-24T00:00:00Z', package_sha256: createHash('sha256').update(pkg).digest('hex'), package_size: pkg.length, ...over };
  m.signature = sign(null, Buffer.from(canonical(m), 'utf8'), privateKey).toString('base64');
  return m as never;
}

describe('on-prem pull updater core (9703)', () => {
  it('refuses unsigned and forged manifests', () => {
    const unsigned = manifest() as Record<string, unknown>; delete unsigned.signature;
    expect(() => verifyManifest(unsigned as never, pub)).toThrow(/unsigned/);
    const forged = manifest() as Record<string, unknown>; forged.version = '9.9.9';
    expect(() => verifyManifest(forged as never, pub)).toThrow(/does not verify/);
    expect(verifyManifest(manifest(), pub).version).toBe('2.0.0');
  });
  it('refuses older versions (anti-rollback) unless the customer admin overrides', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(() => assertNotRollback(manifest({ version: '0.9.0' }), '1.0.0')).toThrow(/anti-rollback/);
    expect(() => assertNotRollback(manifest({ version: '0.9.0' }), '1.0.0', true)).not.toThrow();
  });
  it('verifies package size and SHA-256 against the signed manifest', () => {
    expect(() => verifyPackage(manifest(), pkg)).not.toThrow();
    expect(() => verifyPackage(manifest(), Buffer.from('tampered'))).toThrow(/size|SHA-256/);
  });
  it('refuses non-monotonic sequence and channel mismatch; destructive expand SQL refused', () => {
    expect(() => assertNotRollback(manifest({ sequence: 5 }) as never, '1.0.0', false, 5)).toThrow(/sequence/);
    expect(() => assertNotRollback(manifest({ sequence: 6 }) as never, '1.0.0', false, 5)).not.toThrow();
    expect(() => assertNotRollback(manifest({ channel: 'beta' }) as never, '1.0.0', false, 0, 'stable')).toThrow(/channel/);
    expect(() => assertNonDestructive('DROP TABLE t;', 'expand')).toThrow(/destructive/);
    expect(() => assertNonDestructive('DROP TABLE t;', 'contract')).not.toThrow();
  });
  it('matches the host report token only against its stored hash', () => {
    const hash = createHash('sha256').update('host-token').digest('hex');
    expect(reportTokenMatches('host-token', hash)).toBe(true);
    expect(reportTokenMatches('wrong', hash)).toBe(false);
    expect(reportTokenMatches('host-token', '')).toBe(false);
  });
  it('negative: host claim settings never carry the report token hash or unknown keys', () => {
  const out = hostClaimSettings({ 'updater.mode': 'manual_approve', 'updater.approved_version': '2.0.0', 'updater.report_token_hash': 'a'.repeat(64), 'support.company_email': 'x@example.com' });
  expect(out).toEqual({ mode: 'manual_approve', approved_version: '2.0.0' });
  expect(JSON.stringify(out)).not.toContain('a'.repeat(64));
  });
});
