import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { redactError, redactSecrets } from '../src/settings/redaction';
import { readCurrentKek, runSecurityPreflight } from '../src/settings/security-preflight';

describe('SET-05 redaction (decision 806): zero leakage', () => {
  it('masks secret-shaped keys deeply and keeps metadata visible', () => {
    const out = redactSecrets({
      name: 'trust-kek', status: 'active', kek_version: 2, last_rotation: '2026-12-29',
      secret: 's3cr3t', nested: { api_key: 'sk-live-123456789', token: 'abc', provider: 'local-file' },
      list: [{ password: 'hunter2', kind: 'vendor_keys' }],
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    for (const leak of ['s3cr3t', 'sk-live-123456789', 'hunter2']) expect(text).not.toContain(leak);
    expect(out).toMatchObject({ name: 'trust-kek', kek_version: 2, last_rotation: '2026-12-29' });
  });

  it('masks key material inside free text, errors and audit payloads', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIBsecretmaterial\n-----END PRIVATE KEY-----';
    const text = redactError(new Error(`save failed ${pem} Bearer abcdefgh12345678 vault:v3:xyz`));
    expect(text).not.toContain('MIIBsecretmaterial');
    expect(text).not.toContain('abcdefgh12345678');
    expect(text).not.toContain('vault:v3:xyz');
    expect(JSON.stringify(redactSecrets({ detail: pem }))).not.toContain('MIIBsecretmaterial');
    expect(redactError(new Error('stored v3:eyJ2IjozLCJraW5kIjoia2V5X3Byb3ZpZGVyIn0 leaked')))
      .not.toContain('eyJ2Ijoz');
  });
});

describe('SET-05 security preflight (decision 806)', () => {
  const kekPath = (mode: number): string => {
    const dir = mkdtempSync(join(tmpdir(), 'preflight-'));
    const path = join(dir, 'trust-kek.json');
    writeFileSync(path, JSON.stringify({
      key_id: 'trust-kek', current_version: 2,
      keys: { 1: randomBytes(32).toString('base64'), 2: randomBytes(32).toString('base64') },
    }));
    chmodSync(path, mode);
    return path;
  };

  it('passes with a 0400 KEK, a clean bundle and a verified cycle', async () => {
    const path = kekPath(0o400);
    const report = await runSecurityPreflight({
      kekPath: path,
      loadKek: () => readCurrentKek(path),
      trustBundle: async () => ({ envelopes: 4, unreadable: 0 }),
    });
    expect(report.ok).toBe(true);
    expect(report.checks.map((c) => c.name)).toEqual([
      'kek_present', 'kek_permissions', 'encrypt_decrypt_cycle', 'trust_bundle_integrity',
      'restore_kek_link',
    ]);
    expect(report.checks.find((c) => c.name === 'restore_kek_link')?.status).toBe('pass');
    expect(report.checks.find((c) => c.name === 'encrypt_decrypt_cycle')?.kek_version).toBe(2);
  });

  it('fails on loose KEK permissions, a missing KEK and an unreadable bundle, leaking nothing', async () => {
    const loose = kekPath(0o644);
    const looseReport = await runSecurityPreflight({
      kekPath: loose, loadKek: () => readCurrentKek(loose),
      trustBundle: async () => ({ envelopes: 4, unreadable: 1 }),
    });
    expect(looseReport.ok).toBe(false);
    expect(looseReport.checks.find((c) => c.name === 'kek_permissions')?.status).toBe('fail');
    expect(looseReport.checks.find((c) => c.name === 'trust_bundle_integrity')?.status).toBe('fail');

    const missing = join(tmpdir(), 'no-such-kek-file.json');
    const missingReport = await runSecurityPreflight({
      kekPath: missing, loadKek: () => readCurrentKek(missing),
      trustBundle: async () => ({ envelopes: 0, unreadable: 0 }),
    });
    expect(missingReport.ok).toBe(false);
    expect(missingReport.checks.find((c) => c.name === 'kek_present')?.status).toBe('fail');
    expect(missingReport.checks.find((c) => c.name === 'encrypt_decrypt_cycle')?.status).toBe('fail');
    expect(missingReport.checks.find((c) => c.name === 'restore_kek_link')?.status).toBe('pass');
    const blocked = await runSecurityPreflight({
      kekPath: missing, loadKek: () => readCurrentKek(missing),
      trustBundle: async () => ({ envelopes: 2, unreadable: 0 }),
    });
    expect(blocked.checks.find((c) => c.name === 'restore_kek_link')?.status).toBe('fail');
    const transit = await runSecurityPreflight({
      kekPath: null, loadKek: () => null, externalKek: true,
      trustBundle: async () => ({ envelopes: 2, unreadable: 0 }),
    });
    expect(transit.ok).toBe(true);
    expect(JSON.stringify(missingReport)).not.toMatch(/[A-Za-z0-9+/]{40,}={0,2}/);
  });
});
