import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptSecretEnvelope, encryptSecretEnvelope, envelopeMetadata,
  parseSecretEnvelope, rewrapSecretEnvelope, unwrapDekWithKek,
} from '../src/trust/envelope';
import {
  KekProvider, loadKekFile, normalizeKekSettings, resolveKekPath, restoreKekBlockers,
} from '../src/trust/kek-provider';

const kekFile = (keys: Record<string, Buffer>, current: number, mode = 0o400): string => {
  const dir = mkdtempSync(join(tmpdir(), 'kek-'));
  const path = join(dir, 'trust-kek.json');
  writeFileSync(path, JSON.stringify({
    key_id: 'trust-kek', current_version: current,
    keys: Object.fromEntries(Object.entries(keys).map(([v, k]) => [v, k.toString('base64')])),
  }));
  chmodSync(path, mode);
  return path;
};
const provider = (path: string, version = 1) => new KekProvider(normalizeKekSettings({
  enabled: true, provider: 'local-file', path, key_id: 'trust-kek', kek_version: version,
}));

describe('ARC-06 envelope DEK/KEK (decision 806)', () => {
  it('per-secret random DEK: same plaintext twice gives different DEK, iv and ciphertext; zero plaintext stored', async () => {
    const kek = randomBytes(32);
    const p = provider(kekFile({ 1: kek }, 1));
    const ref = p.activeRef();
    const a = await encryptSecretEnvelope('key_provider', 's3cr3t-value', ref, (dek) => p.wrapDek(dek, 'key_provider', ref));
    const b = await encryptSecretEnvelope('key_provider', 's3cr3t-value', ref, (dek) => p.wrapDek(dek, 'key_provider', ref));
    const ea = parseSecretEnvelope(a)!;
    const eb = parseSecretEnvelope(b)!;
    expect(ea.wrapped_dek).not.toBe(eb.wrapped_dek);
    expect(ea.iv).not.toBe(eb.iv);
    expect(ea.ct).not.toBe(eb.ct);
    expect(a).not.toContain('s3cr3t-value');
    expect(Buffer.from(a.slice(3), 'base64url').toString('utf8')).not.toContain('s3cr3t-value');
    // KEK wraps the DEK only: the KEK alone cannot decrypt the secret ct.
    const dek = unwrapDekWithKek(kek, ea.wrapped_dek, 'key_provider', ref)!;
    expect(dek.length).toBe(32);
    expect(dek.equals(kek)).toBe(false);
    await expect(decryptSecretEnvelope(a, (env) => p.unwrapDek(env))).resolves.toBe('s3cr3t-value');
    expect(envelopeMetadata(a)).toEqual({ kind: 'key_provider', provider: 'local-file', key_id: 'trust-kek', kek_version: 1 });
  });

  it('rotation + re-wrap: v1 envelope re-wraps to v2 without re-entry; old KEK alone then fails', async () => {
    const k1 = randomBytes(32);
    const k2 = randomBytes(32);
    const path = kekFile({ 1: k1, 2: k2 }, 1);
    const p1 = provider(path, 1);
    const stored = await encryptSecretEnvelope('excel_signing', 'signing-key-material', p1.activeRef(),
      (dek) => p1.wrapDek(dek, 'excel_signing', p1.activeRef()));
    // Rotate: same file now current=2 (both versions present during overlap).
    chmodSync(path, 0o600); // 0400 file: owner must re-open write access before rewriting
    writeFileSync(path, JSON.stringify({
      key_id: 'trust-kek', current_version: 2,
      keys: { 1: k1.toString('base64'), 2: k2.toString('base64') },
    }));
    chmodSync(path, 0o400);
    const p2 = provider(path, 2);
    const rewrapped = await rewrapSecretEnvelope(stored, p2.activeRef(),
      (env) => p2.unwrapDek(env), (dek, ref) => p2.wrapDek(dek, 'excel_signing', ref));
    expect(rewrapped).not.toBeNull();
    expect(envelopeMetadata(rewrapped!)?.kek_version).toBe(2);
    await expect(decryptSecretEnvelope(rewrapped!, (env) => p2.unwrapDek(env)))
      .resolves.toBe('signing-key-material');
    // After dropping v1 from the file, the old envelope is unreadable and
    // the re-wrapped one still opens: rotation completed with no downtime.
    chmodSync(path, 0o600);
    writeFileSync(path, JSON.stringify({
      key_id: 'trust-kek', current_version: 2, keys: { 2: k2.toString('base64') },
    }));
    chmodSync(path, 0o400);
    await expect(decryptSecretEnvelope(stored, (env) => p2.unwrapDek(env))).resolves.toBeNull();
    await expect(decryptSecretEnvelope(rewrapped!, (env) => p2.unwrapDek(env)))
      .resolves.toBe('signing-key-material');
  });

  it('KEK file must be owner-only 0400; docker/systemd paths resolve outside the database', () => {
    const loose = kekFile({ 1: randomBytes(32) }, 1, 0o644);
    expect(() => loadKekFile(loose)).toThrow(/0400/);
    expect(provider(loose).status().present).toBe(false);
    const docker = normalizeKekSettings({ provider: 'docker-secret', name: 'trust-kek' });
    expect(resolveKekPath(docker)).toBe('/run/secrets/trust-kek');
    const systemd = normalizeKekSettings({ provider: 'systemd-credential', name: 'trust-kek' });
    expect(resolveKekPath(systemd, '/run/credentials/api'))
      .toBe('/run/credentials/api/trust-kek');
    expect(resolveKekPath(systemd)).toBeNull();
    const ok = provider(kekFile({ 1: randomBytes(32), 2: randomBytes(32) }, 2));
    const status = ok.status();
    expect(status).toMatchObject({ present: true, mode_ok: true, kek_version: 2, versions: [1, 2] });
    expect(JSON.stringify(status)).not.toMatch(/[A-Za-z0-9+/]{40,}={0,2}/);
  });

  it('vault-transit adapter wraps only the DEK and records its version', async () => {
    const seen: Buffer[] = [];
    const vault = {
      wrap: async (dek: Buffer) => { seen.push(Buffer.from(dek)); return `vault:v3:${dek.toString('base64')}`; },
      unwrap: async (wrapped: string) => Buffer.from(wrapped.replace('vault:v3:', ''), 'base64'),
    };
    const p = new KekProvider(normalizeKekSettings({
      provider: 'vault-transit', endpoint: 'https://vault.example', key_id: 'trust-kek', kek_version: 3,
    }), vault);
    const ref = p.activeRef();
    const stored = await encryptSecretEnvelope('vendor_keys', 'vendor-secret', ref,
      (dek) => p.wrapDek(dek, 'vendor_keys', ref));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.toString('utf8')).not.toContain('vendor-secret');
    expect(envelopeMetadata(stored)).toMatchObject({ provider: 'vault-transit', kek_version: 3 });
    await expect(decryptSecretEnvelope(stored, (env) => p.unwrapDek(env))).resolves.toBe('vendor-secret');
  });

  it('ARC-12 restore link: missing KEK or absent version blocks, present KEK clears', () => {
    const envelopes = {
      key_provider: { kind: 'key_provider', provider: 'local-file', key_id: 'trust-kek', kek_version: 1 },
      vendor_keys: { kind: 'vendor_keys', provider: 'local-file', key_id: 'trust-kek', kek_version: 2 },
      excel_signing: null,
    };
    const missing = new KekProvider(normalizeKekSettings({
      provider: 'local-file', path: '/nonexistent/trust-kek.json',
    })).status();
    expect(restoreKekBlockers(missing, envelopes)).toEqual([
      'kek_missing_for_stored_envelope:key_provider',
      'kek_missing_for_stored_envelope:vendor_keys',
    ]);
    const v2Only = provider(kekFile({ 2: randomBytes(32) }, 2)).status();
    expect(restoreKekBlockers(v2Only, envelopes))
      .toEqual(['kek_version_absent:key_provider:v1']);
    const both = provider(kekFile({ 1: randomBytes(32), 2: randomBytes(32) }, 2)).status();
    expect(restoreKekBlockers(both, envelopes)).toEqual([]);
    expect(JSON.stringify(restoreKekBlockers(missing, envelopes)))
      .not.toMatch(/[A-Za-z0-9+/]{40,}={0,2}/);
  });
});
