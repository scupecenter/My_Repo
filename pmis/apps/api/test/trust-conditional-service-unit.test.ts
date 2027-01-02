import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TrustConditionalService } from '../src/trust/trust-conditional.service';
import { FakeDb, UNIT_UUID, adminAuth, fakeConfig, fakeDoor, refusal } from './unit-door-fakes';

/**
 * The conditional-trust service over an in-memory settings/secret/key store:
 * seal-vault lifecycle, settings activation gates, VC issue/verify, OAuth
 * clients and key registry run for real (real crypto, fake doors only).
 * The KEK provider starts disabled so secrets seal under the vault key; one
 * test enables a real local KEK file for the envelope/rewrap paths.
 */
const PASSPHRASE = 'correct horse battery staple';

function setup() {
  const settings = new Map<string, unknown>([
    ['trust.kek_provider', { enabled: false }],
  ]);
  const secrets = new Map<string, string>();
  const keys: Record<string, unknown>[] = [];
  const clients = new Map<string, Record<string, unknown>>();
  const db = new FakeDb((call) => {
    const t = call.text;
    const v = call.values;
    if (t.includes('FROM settings WHERE key')) {
      const key = String(v[0] ?? 'trust.oauth_service');
      return settings.has(key) ? [{ v: settings.get(key) }] : [];
    }
    if (t.includes('admin_save_setting')) {
      settings.set(String(v[0]), JSON.parse(String(v[1])));
      return [{ j: { ok: true } }];
    }
    if (t.includes('trust_secret_read')) {
      const kind = /trust_secret_read\('([a-z_]+)'/.exec(t)?.[1] ?? String(v[0] ?? '');
      return [{ j: secrets.get(kind) ?? null }];
    }
    if (t.includes('trust_secret_save')) {
      const literal = /trust_secret_save\('([a-z_]+)'/.exec(t)?.[1];
      const kind = literal ?? String(v[0] ?? '');
      const enc = (literal ? v[0] : v[1]) as string | null;
      if (enc) secrets.set(kind, enc);
      else secrets.delete(kind);
      return [{ j: { ok: true } }];
    }
    if (t.includes('trust_secret_status')) {
      return [{ j: {
        key_provider: secrets.has('key_provider'),
        verifiable_credential: secrets.has('verifiable_credential'),
        excel_signing: secrets.has('excel_signing'),
        vendor_keys: secrets.has('vendor_keys'),
      } }];
    }
    if (t.includes('WITH retired AS')) {
      const row = {
        purpose: v[1], kid: v[2], key_version: 2, status: 'active', provider: 'local',
        created_at: '2027-01-01T00:00:00Z', expires_at: null, verify_until: null, retired_count: 1,
      };
      keys.push(row);
      return [row];
    }
    if (t.includes('INSERT INTO trust_keys')) {
      const row = {
        purpose: v[0], kid: v[1], key_version: v[2] ?? keys.length + 1, provider: v[3] ?? v[2],
        status: 'active', created_at: '2027-01-01T00:00:00Z', expires_at: null, verify_until: null,
      };
      keys.push(row);
      return [row];
    }
    if (t.includes('UPDATE trust_keys SET status')) {
      const row = keys.find((k) => k.purpose === v[3] && k.kid === v[4]);
      if (!row) return [];
      row.status = v[0];
      return [{ purpose: row.purpose, kid: row.kid, status: row.status, verify_until: null }];
    }
    if (t.includes('INSERT INTO oauth_service_clients')) {
      const id = UNIT_UUID;
      clients.set(id, {
        id, secret_hash: v[1], scopes: v[2], quota_per_minute: v[3], revoked_at: null,
      });
      return [{ id }];
    }
    if (t.includes('trust_oauth_client_verify')) {
      const c = clients.get(String(v[0]));
      if (!c) return [];
      return [{
        id: c.id, scopes: c.scopes, quota_per_minute: c.quota_per_minute,
        revoked_at: c.revoked_at, secret_ok: c.secret_hash === v[1],
      }];
    }
    if (t.includes('UPDATE oauth_service_clients')) {
      const c = clients.get(String(v[0]));
      if (!c || c.revoked_at) return [];
      c.revoked_at = new Date();
      return [{ id: c.id }];
    }
    if (t.includes('trust_oauth_wipe')) {
      const n = clients.size;
      clients.clear();
      return [{ n }];
    }
    if (t.includes('FROM trust_keys WHERE purpose')) {
      return keys.filter((k) => k.purpose === v[0]);
    }
    if (t.includes('FROM trust_keys ORDER BY')) return [...keys];
    if (t.includes('UPDATE mobile_device_revocations')) {
      return v[2] === 'device-1' || v[0] === 'device-1' ? [{ device_id: 'device-1' }] : [];
    }
    return [{ j: { ok: true } }];
  });
  const config = fakeConfig();
  const svc = new TrustConditionalService(fakeDoor(db), config);
  return { db, settings, secrets, keys, clients, config, svc };
}

const nonAdmin = { user: { id: UNIT_UUID }, state: { isAdmin: false } } as never;
const reason = { reason: 'unit test change' };

describe('TrustConditionalService seal vault (unit)', () => {
  it('setup, status, lock, wrong/right unlock and host-key auto-unlock', async () => {
    const { svc, config } = setup();
    await expect(svc.sealStatus()).resolves.toMatchObject({ configured: false, unlocked: false });
    await expect(svc.autoUnlockSealVault()).resolves.toBe(false);
    await refusal(svc.unlockSealVault(adminAuth, { passphrase: PASSPHRASE }), /No seal vault/);
    await expect(svc.setupSealVault(nonAdmin, { passphrase: PASSPHRASE, ...reason })).rejects.toThrow();
    const created = await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    expect(created).toMatchObject({ configured: true, unlocked: true, unlock_mode: 'host_key', auto_unlock_ready: true });
    expect(config.fileEnc.keys.has('vault1')).toBe(true);
    await refusal(svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason }), /already exists/);
    await expect(svc.sealStatus()).resolves.toMatchObject({ configured: true, unlocked: true, locked_warning: null });
    await expect(svc.kmsRestartReadiness()).resolves.toMatchObject({
      configured: true, unlock_mode: 'host_key', auto_unlock_material_present: true,
    });

    await expect(svc.lockSealVault(adminAuth)).resolves.toEqual({ configured: true, unlocked: false });
    expect(config.fileEnc.keys.has('vault1')).toBe(false);
    const locked = await svc.sealStatus();
    expect(locked.locked_warning).toMatch(/automatic unlock did not succeed/);
    await refusal(svc.unlockSealVault(adminAuth, { passphrase: 'wrong passphrase here' }), /Wrong seal passphrase/);
    // Host-key mode auto-unlocks from the wrapped key, no passphrase needed.
    await expect(svc.autoUnlockSealVault()).resolves.toBe(true);
    await expect(svc.autoUnlockSealVault()).resolves.toBe(true);
    await svc.lockSealVault(adminAuth);
    await expect(svc.unlockSealVault(adminAuth, { passphrase: PASSPHRASE }))
      .resolves.toMatchObject({ unlocked: true });
    await svc.onModuleDestroy();
  });

  it('passphrase mode never auto-unlocks and says so', async () => {
    const { svc } = setup();
    const created = await svc.setupSealVault(adminAuth,
      { passphrase: PASSPHRASE, unlock_mode: 'passphrase', ...reason });
    expect(created.auto_unlock_ready).toBe(true);
    await svc.lockSealVault(adminAuth);
    await expect(svc.autoUnlockSealVault()).resolves.toBe(false);
    expect((await svc.sealStatus()).locked_warning).toMatch(/pauses until an admin unlocks/);
    expect((await svc.kmsRestartReadiness()).blockers).toContain('passphrase_mode_never_auto_unlocks');
  });

  it('status aggregates every slice with defaults while nothing is imposed', async () => {
    const { svc } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    const status = await svc.status();
    expect(status.keys).toEqual([]);
    expect(status.rotation_alerts).toEqual([]);
    expect(status.key_provider).toMatchObject({ imposed: false });
    expect(status.oauth_service).toMatchObject({ enabled: false });
    expect(status.seal_vault).toMatchObject({ configured: true, unlocked: true });
    expect(status.activation_secrets).toMatchObject({ key_provider: false });
    expect(status.secret_envelopes).toMatchObject({ key_provider: null });
  });
});

describe('TrustConditionalService settings, VC and OAuth (unit)', () => {
  it('saveSettings generates a VC key, issues and verifies credentials, refuses tampering', async () => {
    const { svc, secrets } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    await refusal(svc.issueVc(adminAuth, { family: 'asset', ref: 'a1', code: 'A-1' }), /off/);
    const saved = await svc.saveSettings(adminAuth, {
      ...reason,
      verifiable_credential: { external_consumer_enabled: true, issuer_did: 'did:web:example.test' },
      vc_generate_key: true,
      oauth_service: { enabled: true, token_ttl_seconds: 600, default_quota_per_minute: 2 },
      key_rotation: { overlap_days: 30 },
    });
    expect(saved.verifiable_credential).toMatchObject({ external_consumer_enabled: true });
    expect(secrets.has('verifiable_credential')).toBe(true);
    expect(secrets.get('verifiable_credential')).not.toContain('PRIVATE KEY');

    const issued = await svc.issueVc(adminAuth, { family: 'asset', ref: 'a1', code: 'A-1' });
    expect(issued.credential.issuer).toBe('did:web:example.test');
    expect(JSON.parse(issued.qr_payload).subject.code).toBe('A-1');
    await expect(svc.verifyVc({ credential: issued.credential }))
      .resolves.toMatchObject({ integrity: 'valid', revocation_fresh: false });
    const tampered = { ...issued.credential, subject: { ...issued.credential.subject, code: 'A-2' } };
    await expect(svc.verifyVc({ credential: tampered })).resolves.toMatchObject({ integrity: 'invalid' });
    await expect(svc.testVc(adminAuth, {})).resolves.toMatchObject({ ok: true, activated: true });
    await refusal(svc.testVc(adminAuth, { vc_signing_key_pem: 'not a pem' }), /not a readable/);
  });

  it('OAuth clients: create once, scoped token, quota, wrong secret, revoke, wipe', async () => {
    const { svc, settings } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    await refusal(svc.createOAuthClient(adminAuth, { name: 'reader', scopes: ['reports:read'] }), /turned off/);
    settings.set('trust.oauth_service', { enabled: true, token_ttl_seconds: 600, default_quota_per_minute: 1 });
    const client = await svc.createOAuthClient(adminAuth, { name: 'reader', scopes: ['reports:read'] });
    expect(client.client_secret).toMatch(/^svc_/);
    const grant = {
      grant_type: 'client_credentials', client_id: client.client_id,
      client_secret: client.client_secret, scope: 'reports:read',
    };
    const token = await svc.oauthToken(grant);
    expect(token).toMatchObject({ token_type: 'Bearer', scope: 'reports:read', expires_in: 600 });
    expect(token.access_token.length).toBeGreaterThan(20);
    await refusal(svc.oauthToken(grant), /quota_exceeded/);
    await refusal(svc.oauthToken({ ...grant, client_secret: 'wrong' }), /refused/);
    await refusal(svc.oauthToken({ ...grant, scope: 'reports:write' }), /refused/);
    await expect(svc.testOAuth(adminAuth, {})).resolves.toMatchObject({ ok: true, enabled: true });
    await expect(svc.revokeOAuthClient(adminAuth, { client_id: client.client_id, ...reason }))
      .resolves.toMatchObject({ revoked: true });
    await refusal(svc.revokeOAuthClient(adminAuth, { client_id: client.client_id, ...reason }), /No active OAuth client/);
    await expect(svc.wipeSecret(adminAuth, { kind: 'oauth_service', ...reason }))
      .resolves.toMatchObject({ wiped: true, clients_deleted: 1 });
    expect(settings.get('trust.oauth_service')).toMatchObject({ enabled: false });
  });

  it('locked vault refuses OAuth signing and secret saving', async () => {
    const { svc, settings } = setup();
    settings.set('trust.oauth_service', { enabled: true });
    await refusal(svc.testOAuth(adminAuth, {}), /locked/);
    await refusal(svc.saveSettings(adminAuth, { ...reason, key_provider_secret: 'secret-value' }), /seal vault/);
    // Disabling OAuth while locked is never blocked.
    await expect(svc.saveSettings(adminAuth, { ...reason, oauth_service: { enabled: false } }))
      .resolves.toMatchObject({ oauth_service: { enabled: false } });
  });

  it('saveSettings refuses conflicting clear/enter, imposed-without-purpose and non-signing purposes', async () => {
    const { svc } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    await refusal(svc.saveSettings(adminAuth, {
      ...reason, clear_key_provider_secret: true, key_provider_secret: 'x',
    }), /one or the other/);
    await refusal(svc.saveSettings(adminAuth, {
      ...reason, clear_vc_secret: true, vc_generate_key: true,
    }), /one or the other/);
    await refusal(svc.saveSettings(adminAuth, {
      ...reason, key_provider: { imposed: true, by_purpose: {} },
    }), /at least one purpose/);
    await refusal(svc.saveSettings(adminAuth, {
      ...reason,
      key_provider: { imposed: true, by_purpose: { qr_label: { provider: 'kms' } } },
    }), /needs key_id and endpoint/);
    await refusal(svc.saveSettings(adminAuth, {
      ...reason,
      key_provider: { imposed: false, by_purpose: { context: { provider: 'kms', key_id: 'k', endpoint: 'https://127.0.0.1' } } },
    }), /no message-signing consumer/);
    await refusal(svc.saveSettings(adminAuth, { ...reason }), /No trust setting/);
    await refusal(svc.saveSettings(adminAuth, {
      ...reason, verifiable_credential: { external_consumer_enabled: true, issuer_did: '' },
    }), /issuer DID/);
    await refusal(svc.saveSettings(adminAuth, {
      ...reason, vendor_public_key_pem: 'not a pem',
    }), /PEM public key/);
  });

  it('excel/vendor secrets save sealed and wipe deactivates their slices', async () => {
    const { svc, secrets, settings } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    await svc.saveSettings(adminAuth, {
      ...reason,
      excel_signing_key: 'excel-signing-key-123456',
      excel_signing_old_keys: ['excel-old-key-123456789'],
      vendor_public_key_pem: '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----',
    });
    expect(secrets.has('excel_signing')).toBe(true);
    expect(secrets.get('excel_signing')).not.toContain('excel-signing-key');
    await expect(svc.wipeSecret(adminAuth, { kind: 'excel_signing', ...reason }))
      .resolves.toMatchObject({ wiped: true });
    expect(secrets.has('excel_signing')).toBe(false);
    await svc.saveSettings(adminAuth, { ...reason, key_provider_secret: 'provider-secret' });
    await expect(svc.wipeSecret(adminAuth, { kind: 'key_provider', ...reason }))
      .resolves.toMatchObject({ wiped: true });
    expect(settings.get('trust.key_provider')).toEqual({ imposed: false, by_purpose: {} });
    await expect(svc.wipeSecret(adminAuth, { kind: 'verifiable_credential', ...reason }))
      .resolves.toMatchObject({ wiped: true });
    expect(settings.get('trust.verifiable_credential'))
      .toMatchObject({ external_consumer_enabled: false });
  });
});

describe('TrustConditionalService key registry and routed signing (unit)', () => {
  it('register, rotate locally, revoke and device wipe report', async () => {
    const { svc } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    await expect(svc.registerKey(adminAuth, { purpose: 'qr_label', kid: 'qr-1' }))
      .resolves.toMatchObject({ purpose: 'qr_label', kid: 'qr-1', status: 'active' });
    const rotated = await svc.rotateKey(adminAuth, { purpose: 'qr_label', kid: 'qr-2', ...reason });
    expect(rotated).toMatchObject({ kid: 'qr-2', rotated: true });
    await expect(svc.revokeKey(adminAuth, { purpose: 'qr_label', kid: 'qr-1', ...reason }))
      .resolves.toMatchObject({ status: 'revoked' });
    await refusal(svc.revokeKey(adminAuth, { purpose: 'qr_label', kid: 'missing', ...reason }), /No active key/);
    await expect(svc.revokeDevice(adminAuth, { device_id: 'device-1', ...reason }))
      .resolves.toMatchObject({ revoked: true, wipe: 'required_on_next_contact' });
    await expect(svc.deviceWipeReport({ device_id: 'device-1', wiped_entries: 3, wiped_actions: 1 }))
      .resolves.toEqual({ device_id: 'device-1', wipe_recorded: true });
    await refusal(svc.deviceWipeReport({ device_id: 'other', wiped_entries: 0, wiped_actions: 0 }), /not revoked/);
  });

  it('local signing passes through; imposed local and unreachable providers fail closed', async () => {
    const { svc, settings, keys } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    const local = () => ({ signature: Buffer.from('local-sig'), kid: 'local-1' });
    await expect(svc.signForPurpose('qr_label', Buffer.from('m'), local))
      .resolves.toMatchObject({ provider: 'local', kid: 'local-1' });
    await refusal(svc.verifyForPurpose('qr_label', Buffer.from('m'), Buffer.from('s'), null, () => true), /no external key provider/);

    settings.set('trust.key_provider', { imposed: true, by_purpose: { qr_label: { provider: 'local' } } });
    await refusal(svc.signForPurpose('qr_label', Buffer.from('m'), local), /set to local/);
    await expect(svc.issueVc(adminAuth, { family: 'asset', ref: 'a', code: 'A' })).rejects.toThrow();

    settings.set('trust.key_provider', {
      imposed: true,
      by_purpose: { qr_label: { provider: 'kms', key_id: 'k1', endpoint: 'https://127.0.0.1/sign' } },
    });
    keys.push({
      purpose: 'qr_label', kid: 'qr-1', key_version: 1, status: 'active',
      created_at: '2027-01-01T00:00:00Z', expires_at: null, verify_until: null,
    });
    await refusal(svc.signForPurpose('qr_label', Buffer.from('m'), local), /without local fallback/);
    await refusal(svc.verifyForPurpose('qr_label', Buffer.from('m'), Buffer.from('s'), 1, () => true), /without local fallback|failed/);
    await refusal(svc.testKeyProvider(adminAuth, { purpose: 'qr_label' }), /test failed/);
    await refusal(svc.testKeyProvider(adminAuth, { purpose: 'context' }), /no message-signing consumer/);
    await refusal(svc.rotateKey(adminAuth, { purpose: 'qr_label', kid: 'qr-9', provider: 'local', ...reason }), /rotation to a local key is refused/);
  });

  it('registry guard stops signing when no active key may sign', async () => {
    const { svc, settings, keys } = setup();
    settings.set('trust.key_provider', {
      imposed: true,
      by_purpose: { qr_label: { provider: 'kms', key_id: 'k1', endpoint: 'https://127.0.0.1/sign' } },
    });
    keys.push({
      purpose: 'qr_label', kid: 'qr-old', key_version: 1, status: 'verify_only',
      created_at: '2026-01-01T00:00:00Z', expires_at: null, verify_until: '2027-06-01T00:00:00Z',
    });
    await refusal(svc.signForPurpose('qr_label', Buffer.from('m'),
      () => ({ signature: Buffer.from('x'), kid: 'x' })), /No active key/);
    keys[0]!.status = 'compromised';
    await refusal(svc.verifyForPurpose('qr_label', Buffer.from('m'), Buffer.from('s'), 1, () => true), /verify overlap/);
  });
});

describe('TrustConditionalService KEK envelope and rewrap (unit)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unit-kek-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('secrets seal as KEK envelopes, read back, and rewrap reports already-current', async () => {
    const kekPath = join(dir, 'kek.key');
    writeFileSync(kekPath, 'ab'.repeat(32));
    chmodSync(kekPath, 0o400);
    const { svc, settings, secrets } = setup();
    await svc.setupSealVault(adminAuth, { passphrase: PASSPHRASE, ...reason });
    // Vault-sealed secret first (KEK disabled), then KEK on: rewrap converts it.
    await svc.saveSettings(adminAuth, { ...reason, key_provider_secret: 'provider-secret' });
    const vaultSealed = secrets.get('key_provider');
    settings.set('trust.kek_provider', { enabled: true, provider: 'local-file', path: kekPath });
    const rewrapped = await svc.rewrapSecrets(adminAuth, reason);
    expect(rewrapped.results).toContainEqual(
      expect.objectContaining({ kind: 'key_provider', action: 'rewrapped' }));
    expect(rewrapped.results).toContainEqual(
      expect.objectContaining({ kind: 'verifiable_credential', action: 'absent' }));
    expect(secrets.get('key_provider')).not.toBe(vaultSealed);
    const again = await svc.rewrapSecrets(adminAuth, reason);
    expect(again.results).toContainEqual(
      expect.objectContaining({ kind: 'key_provider', action: 'already-current' }));
    // New secrets seal directly as envelopes and the status shows metadata only.
    await svc.saveSettings(adminAuth, { ...reason, excel_signing_key: 'excel-signing-key-123456' });
    const status = await svc.status();
    expect(status.secret_envelopes).toMatchObject({
      key_provider: expect.objectContaining({ kind: 'key_provider' }),
    });
    expect(JSON.stringify(status)).not.toContain('provider-secret');
    settings.set('trust.kek_provider', { enabled: false });
    await refusal(svc.rewrapSecrets(adminAuth, reason), /disabled/);
  });
});
