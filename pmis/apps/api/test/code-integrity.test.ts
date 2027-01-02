import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assessUpdateDescriptor,
  buildIntegrityAlert,
  buildSignedManifest,
  INTEGRITY_SETTING_LABELS,
  parseCodeIntegritySettings,
  parseIntegrityAlertSettings,
  shouldAlert,
  verifyIntegrity,
} from '../src/security/code-integrity';

/** Code integrity (migration 9656): signed manifest over all code files, tamper detection, immediate bilingual alert. */
describe('code integrity fingerprint', () => {
  let root: string;
  let privatePem: string;
  let publicPem: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sham-integrity-'));
    mkdirSync(join(root, 'pmis', 'apps', 'api', 'src'), { recursive: true });
    writeFileSync(join(root, 'pmis', 'apps', 'api', 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'pmis', 'apps', 'api', 'src', 'b.sql'), 'SELECT 1;\n');
    const pair = generateKeyPairSync('ed25519');
    privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('clean tree passes against the signed manifest', () => {
    const manifest = buildSignedManifest(root, privatePem);
    expect(Object.keys(manifest.files).sort()).toEqual(['pmis/apps/api/src/a.ts', 'pmis/apps/api/src/b.sql']);
    expect(verifyIntegrity(root, manifest, publicPem)).toEqual([]);
  });

  it('tampering, deletion and added files are detected', () => {
    const manifest = buildSignedManifest(root, privatePem);
    writeFileSync(join(root, 'pmis', 'apps', 'api', 'src', 'a.ts'), 'export const a = 2; // tampered\n');
    writeFileSync(join(root, 'pmis', 'apps', 'api', 'src', 'c.ts'), 'export const c = 1;\n');
    const findings = verifyIntegrity(root, manifest, publicPem);
    expect(findings.map((f) => `${f.kind}:${f.path}`)).toEqual([
      'modified:pmis/apps/api/src/a.ts',
      'added:pmis/apps/api/src/c.ts',
    ]);
  });

  it('exclusions are honoured on both sides', () => {
    const manifest = buildSignedManifest(root, privatePem, ['pmis/apps/api/src/b.sql']);
    writeFileSync(join(root, 'pmis', 'apps', 'api', 'src', 'b.sql'), 'SELECT 2;\n');
    expect(verifyIntegrity(root, manifest, publicPem, ['pmis/apps/api/src/b.sql'])).toEqual([]);
  });

  it('an unsigned or wrongly signed manifest is itself a finding', () => {
    const manifest = buildSignedManifest(root, privatePem);
    const unsigned = { ...manifest, signature: undefined };
    expect(verifyIntegrity(root, unsigned, publicPem)).toEqual([{ kind: 'unsigned_manifest', path: '' }]);
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(verifyIntegrity(root, manifest, other)).toEqual([{ kind: 'bad_signature', path: '' }]);
    expect(verifyIntegrity(root, null, publicPem)).toEqual([{ kind: 'manifest_missing', path: '' }]);
  });

  it('an unsigned update attempt is detected and a signed one passes', () => {
    expect(assessUpdateDescriptor({ payload: 'update 1.2.3' }, publicPem)).toEqual([{ kind: 'unsigned_update', path: '' }]);
    expect(assessUpdateDescriptor(null, publicPem)).toEqual([{ kind: 'unsigned_update', path: '' }]);
    const payload = 'update 1.2.3 sha256:abc';
    const signature = sign(null, Buffer.from(payload), privatePem).toString('base64');
    expect(assessUpdateDescriptor({ payload, signature }, publicPem)).toEqual([]);
  });

  it('alert is emitted immediately, bilingual, with channels/recipients, and throttled', () => {
    const settings = parseIntegrityAlertSettings({ channels: ['in_app', 'email', 'whatsapp', 'bogus'], throttle_minutes: 30 });
    expect(settings.channels).toEqual(['in_app', 'email', 'whatsapp']);
    const alert = buildIntegrityAlert('code_tamper', [{ kind: 'modified', path: 'pmis/apps/api/src/a.ts' }], settings);
    expect(alert?.title_en).toContain('file modification');
    expect(alert?.title_ar).toContain('سلامة الكود');
    expect(alert?.body_en).toContain('pmis/apps/api/src/a.ts');
    expect(alert?.recipient_roles).toEqual(['system_admin']);
    const unsigned = buildIntegrityAlert('unsigned_update', [{ kind: 'unsigned_update', path: '' }], settings);
    expect(unsigned?.title_en).toContain('unsigned update');
    expect(buildIntegrityAlert('code_tamper', [], settings)).toBeNull();
    expect(buildIntegrityAlert('code_tamper', [{ kind: 'modified', path: 'x.ts' }], { ...settings, enabled: false })).toBeNull();
    const now = new Date('2026-12-12T20:23:00Z');
    expect(shouldAlert(null, 30, now)).toBe(true);
    expect(shouldAlert(new Date('2026-12-12T20:00:00Z'), 30, now)).toBe(false);
    expect(shouldAlert(new Date('2026-12-12T19:00:00Z'), 30, now)).toBe(true);
    expect(shouldAlert(new Date('2026-12-12T20:22:00Z'), 0, now)).toBe(true);
  });

  it('settings parse with safe defaults and every label is bilingual', () => {
    expect(parseCodeIntegritySettings(null)).toMatchObject({ enabled: true, strict_mode: false, check_interval_minutes: 60 });
    expect(parseCodeIntegritySettings({ check_interval_minutes: 0 }).check_interval_minutes).toBe(1);
    expect(parseIntegrityAlertSettings(null)).toMatchObject({ enabled: true, channels: ['in_app', 'email'], throttle_minutes: 60 });
    for (const label of Object.values(INTEGRITY_SETTING_LABELS)) {
      expect(label.en.length).toBeGreaterThan(3);
      expect(label.ar).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

/** Platform contract B15 (docs/reference/platform-contracts.md): buildSignedManifest is
 * vendor/packaging-side only; the client carries the signed manifest and public key. */
describe('buildSignedManifest platform contract', () => {
  let root: string;
  let side: string;
  let privatePem: string;
  let publicPem: string;
  const tool = join(__dirname, '..', '..', '..', 'tools', 'install', 'code-integrity.mjs');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'integrity-root-'));
    side = mkdtempSync(join(tmpdir(), 'integrity-side-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'src', 'b.sql'), 'SELECT 1;\n');
    const pair = generateKeyPairSync('ed25519');
    privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(side, { recursive: true, force: true });
  });

  it('is deterministic for a fixed timestamp and carries no private key material', () => {
    const at = '2027-01-02T00:00:00.000Z';
    const one = buildSignedManifest(root, privatePem, [], at);
    const two = buildSignedManifest(root, privatePem, [], at);
    expect(one).toEqual(two);
    expect(one.format).toBe('workspace-integrity-manifest/1');
    expect(one.algorithm).toBe('SHA-256');
    expect(Object.keys(one.files)).toEqual(['src/a.ts', 'src/b.sql']);
    expect(Buffer.from(one.signature!.value, 'base64')).toHaveLength(64);
    const serialized = JSON.stringify(one);
    expect(serialized).not.toContain('PRIVATE KEY');
    expect(serialized).not.toContain(privatePem.split('\n')[1]);
  });

  it('an empty tree signs to an empty file map and still verifies', () => {
    const empty = mkdtempSync(join(tmpdir(), 'integrity-empty-'));
    try {
      const manifest = buildSignedManifest(empty, privatePem);
      expect(manifest.files).toEqual({});
      expect(verifyIntegrity(empty, manifest, publicPem)).toEqual([]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('parity: the vendor tool and this definition verify each other\'s manifests', () => {
    const keyPath = join(side, 'vendor-private.pem');
    const pubPath = join(side, 'integrity-public-key.pub');
    writeFileSync(keyPath, privatePem);
    writeFileSync(pubPath, publicPem);
    // Tool generates -> installed-copy verification accepts.
    const toolManifestPath = join(side, 'tool-manifest.json');
    execFileSync(process.execPath, [tool, 'generate', '--root', root, '--key', keyPath, '--out', toolManifestPath]);
    const toolManifest = JSON.parse(readFileSync(toolManifestPath, 'utf8'));
    expect(toolManifest.format).toBe('workspace-integrity-manifest/1');
    expect(verifyIntegrity(root, toolManifest, publicPem)).toEqual([]);
    // This definition generates -> tool verification accepts.
    const tsManifestPath = join(side, 'ts-manifest.json');
    writeFileSync(tsManifestPath, JSON.stringify(buildSignedManifest(root, privatePem), null, 2));
    const out = execFileSync(process.execPath,
      [tool, 'verify', '--root', root, '--manifest', tsManifestPath, '--public-key', pubPath], { encoding: 'utf8' });
    expect(out).toContain('verified clean');
  });

  it('parity: a legacy-format manifest still verifies on both sides, new ones never carry it', () => {
    const pubPath = join(side, 'integrity-public-key.pub');
    writeFileSync(pubPath, publicPem);
    const current = buildSignedManifest(root, privatePem, [], '2027-01-02T00:00:00.000Z');
    const legacyBase = { ...current, format: 'sham-integrity-manifest/1' };
    const canonical = JSON.stringify({
      format: legacyBase.format, generated_at: legacyBase.generated_at,
      algorithm: legacyBase.algorithm, files: legacyBase.files,
    });
    const legacy = {
      ...legacyBase,
      signature: { algorithm: 'Ed25519' as const, value: sign(null, Buffer.from(canonical), privatePem).toString('base64') },
    };
    expect(verifyIntegrity(root, legacy, publicPem)).toEqual([]);
    const legacyPath = join(side, 'legacy-manifest.json');
    writeFileSync(legacyPath, JSON.stringify(legacy, null, 2));
    const out = execFileSync(process.execPath,
      [tool, 'verify', '--root', root, '--manifest', legacyPath, '--public-key', pubPath], { encoding: 'utf8' });
    expect(out).toContain('verified clean');
    expect(current.format).not.toBe('sham-integrity-manifest/1');
  });
});
