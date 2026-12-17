import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keyAlerts, maySignNew, mayVerifyOld, rotatePurpose, ROTATION_DEFAULTS, type KeyRecord } from '../src/trust/key-rotation';
import { signWithProvider, KeyProviderUnavailable, normalizeKeyProviderSettings } from '../src/trust/key-provider';
import { issueCredential, verifyCredential, normalizeVcSettings } from '../src/trust/verifiable-credential';
import { authorizeClient, IdempotencyStore, newClientSecret, normalizeOAuthSettings, QuotaWindow } from '../src/trust/oauth-service';

const key = (purpose: KeyRecord['purpose'], kid: string, extra: Partial<KeyRecord> = {}): KeyRecord => ({
  purpose, kid, status: 'active', created_at: '2026-01-01T00:00:00Z', expires_at: null, verify_until: null, ...extra,
});

describe('conditional trust slices (items 4,6,7,21)', () => {
  it('rotation alerts at 90/30/7, revoked refuses new but old verifies through overlap, other purposes untouched', () => {
    const keys = [key('qr_label', 'a', { expires_at: '2026-01-20T00:00:00Z' }), key('report_seal', 'b')];
    expect(keyAlerts(keys, ROTATION_DEFAULTS, new Date('2026-01-01T00:00:00Z'))).toEqual([
      { purpose: 'qr_label', kid: 'a', days_left: 19, alert_at: 30 }]);
    const rotated = rotatePurpose(keys, 'qr_label', key('qr_label', 'a2'), ROTATION_DEFAULTS, new Date('2026-01-01T00:00:00Z'));
    expect(rotated.find((k) => k.kid === 'b')!.status).toBe('active');
    expect(maySignNew(rotated.find((k) => k.kid === 'a')!, ROTATION_DEFAULTS)).toBe(false);
    expect(mayVerifyOld(rotated.find((k) => k.kid === 'a')!, new Date('2026-02-01T00:00:00Z'))).toBe(true);
    expect(mayVerifyOld(key('qr_label', 'x', { status: 'compromised' }))).toBe(false);
  });
  it('HSM/KMS imposed fails closed with no silent local fallback; not imposed stays local', async () => {
    const local = () => Buffer.from('local');
    await expect(signWithProvider(normalizeKeyProviderSettings({}), 'qr_label', Buffer.from('m'), { localSign: local }))
      .resolves.toMatchObject({ provider: 'local' });
    const imposed = normalizeKeyProviderSettings({ imposed: true, by_purpose: { qr_label: { provider: 'kms', key_id: 'k1', endpoint: 'https://kms.example' } } });
    await expect(signWithProvider(imposed, 'qr_label', Buffer.from('m'), { localSign: local })).rejects.toBeInstanceOf(KeyProviderUnavailable);
    await expect(signWithProvider(imposed, 'qr_label', Buffer.from('m'), {
      localSign: local, external: { sign: async () => Buffer.from('kms-sig') },
    })).resolves.toMatchObject({ provider: 'kms' });
  });
  it('VC only for a configured external consumer; integrity offline, revocation not fresh', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pem = (k: typeof privateKey) => k.export({ type: 'pkcs8', format: 'pem' }) as string;
    expect(() => issueCredential(normalizeVcSettings({}), pem(privateKey), { family: 'asset', ref: 'a1', code: 'A-1', jti: 'j1' })).toThrow();
    const cfg = normalizeVcSettings({ external_consumer_enabled: true, issuer_did: 'did:web:example.test' });
    const cred = issueCredential(cfg, pem(privateKey), { family: 'asset', ref: 'a1', code: 'A-1', jti: 'j1' });
    const pub = publicKey.export({ type: 'spki', format: 'pem' }) as string;
    expect(verifyCredential(cred, pub)).toMatchObject({ integrity: 'valid', revocation_fresh: false });
    expect(verifyCredential({ ...cred, subject: { ...cred.subject, code: 'A-2' } }, pub).integrity).toBe('invalid');
  });
  it('OAuth off refuses; scoped client, quota and idempotent replay work', async () => {
    const { secret, hash } = newClientSecret();
    const client = { id: 'c1', scopes: ['reports:read'], quota_per_minute: 2, revoked_at: null };
    expect(authorizeClient(normalizeOAuthSettings({}), client, secret, hash, 'reports:read')).toMatchObject({ ok: false, reason: 'oauth_disabled' });
    const on = normalizeOAuthSettings({ enabled: true });
    expect(authorizeClient(on, client, secret, hash, 'reports:read')).toMatchObject({ ok: true });
    expect(authorizeClient(on, client, secret, hash, 'reports:write')).toMatchObject({ ok: false, reason: 'scope_not_granted' });
    const q = new QuotaWindow();
    expect([q.hit('c1', 2, 0), q.hit('c1', 2, 1000), q.hit('c1', 2, 2000)]).toEqual([0, 0, 58]);
    const store = new IdempotencyStore<number>(); let runs = 0;
    const fn = async () => { runs += 1; return 7; };
    expect(await store.run('k', { a: 1 }, fn)).toEqual({ result: 7, replayed: false });
    expect(await store.run('k', { a: 1 }, fn)).toEqual({ result: 7, replayed: true });
    expect(runs).toBe(1);
    await expect(store.run('k', { a: 2 }, fn)).rejects.toThrow();
  });
});
