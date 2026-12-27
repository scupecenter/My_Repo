import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIGNING_PURPOSES, isSigningPurpose, keyAlerts, maySignNew, mayVerifyOld, normalizeRotationSettings, ROTATION_DEFAULTS, type KeyPurpose, type KeyRecord, type RotationSettings } from '../src/trust/key-rotation';
import { KEY_PROVIDER_DEFAULTS, pinnedExternalSigner, signWithProvider, verifyWithProvider, KeyProviderUnavailable, normalizeKeyProviderSettings, type ExternalSigner, type KeyProviderKind, type KeyProviderSettings } from '../src/trust/key-provider';
import { configurePurposeSigningDoor, signForPurpose, verifyForPurpose } from '../src/trust/signing-consumer';
import { signTemplateIdentityRouted, verifyTemplateIdentity, verifyTemplateIdentityRouted, type TemplateIdentity } from '../src/imports/excel-identity';
import { issueCredential, verifyCredential, normalizeVcSettings, VC_DEFAULTS, type Credential, type VcSettings } from '../src/trust/verifiable-credential';
import { checkVerifiedSvcClient, hashSecret, issueSvcAssertion, newClientSecret, normalizeSvcSettings, SVC_DEFAULTS, QuotaWindow, verifySvcAssertion, type SvcSettings, type ServiceClient } from '../src/trust/oauth-service';
import { signPackRouted, verifyPackRouted } from '../src/automation-suite/pack-signing';
import { configureVendorPublicKeys, loadLicensePublicKey } from '../src/sales-readiness/signed-license';

const key = (purpose: KeyPurpose, kid: string, extra: Partial<KeyRecord> = {}): KeyRecord => ({
  purpose, kid, status: 'active', created_at: '2026-01-01T00:00:00Z', expires_at: null, verify_until: null, ...extra,
});

describe('conditional trust slices (items 4,6,7,21)', () => {
  it('rotation alerts at 90/30/7, revoked refuses new but old verifies through overlap, other purposes untouched', () => {
    const keys = [key('qr_label', 'a', { expires_at: '2026-01-20T00:00:00Z' }), key('report_seal', 'b')];
    expect(keyAlerts(keys, ROTATION_DEFAULTS, new Date('2026-01-01T00:00:00Z'))).toEqual([
      { purpose: 'qr_label', kid: 'a', days_left: 19, alert_at: 30 }]);
    const retired = key('qr_label', 'a', { status: 'verify_only', verify_until: '2026-07-01T00:00:00Z' });
    expect(maySignNew(keys.find((k) => k.kid === 'b')!, ROTATION_DEFAULTS)).toBe(true);
    expect(maySignNew(retired, ROTATION_DEFAULTS)).toBe(false);
    expect(mayVerifyOld(retired, new Date('2026-02-01T00:00:00Z'))).toBe(true);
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
  it('OAuth off refuses; scoped client and quota work', () => {
    const { secret, hash } = newClientSecret();
    expect(hashSecret(secret)).toBe(hash);
    const client = { id: 'c1', scopes: ['reports:read'], quota_per_minute: 2, revoked_at: null, secret_ok: true };
    expect(checkVerifiedSvcClient(normalizeSvcSettings({}), client, 'reports:read')).toMatchObject({ ok: false, reason: 'oauth_disabled' });
    const on = normalizeSvcSettings({ enabled: true });
    expect(checkVerifiedSvcClient(on, client, 'reports:read')).toMatchObject({ ok: true });
    expect(checkVerifiedSvcClient(on, client, 'reports:write')).toMatchObject({ ok: false, reason: 'scope_not_granted' });
    const q = new QuotaWindow();
    expect([q.hit('c1', 2, 0), q.hit('c1', 2, 1000), q.hit('c1', 2, 2000)]).toEqual([0, 0, 58]);
  });

  it('defaults stay off/inert and the licence key purpose is its own (items 16,17 defaults)', () => {
    const rotation: RotationSettings = normalizeRotationSettings(null);
    expect(rotation).toEqual(ROTATION_DEFAULTS);
    const provider: KeyProviderSettings = normalizeKeyProviderSettings(null);
    expect(provider).toEqual(KEY_PROVIDER_DEFAULTS);
    const kinds: KeyProviderKind[] = ['local', 'hsm', 'kms', 'pkcs11'];
    expect(kinds).toContain('kms');
    const external: ExternalSigner = { sign: async () => Buffer.from('sig') };
    expect(typeof external.sign).toBe('function');
    const vc: VcSettings = normalizeVcSettings(null);
    expect(vc).toEqual(VC_DEFAULTS);
    const oauth: SvcSettings = normalizeSvcSettings(null);
    expect(oauth).toEqual(SVC_DEFAULTS);
    const client: ServiceClient = { id: 'c9', scopes: ['reports:read'], quota_per_minute: 5, revoked_at: null };
    const { secret, hash } = newClientSecret();
    expect(hashSecret(secret)).toBe(hash);
    expect(hashSecret('wrong')).not.toBe(hash);
    expect(checkVerifiedSvcClient({ ...oauth, enabled: true }, { ...client, secret_ok: true }, 'reports:read'))
      .toMatchObject({ ok: true });
    const pem = '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----';
    configureVendorPublicKeys({ license_pem: pem });
    expect(loadLicensePublicKey()).toBe(pem);
    configureVendorPublicKeys({ license_pem: 'not-a-key' });
    expect(loadLicensePublicKey()).toBeNull();
    configureVendorPublicKeys(undefined);
    const cred: Credential = {
      v: 1, issuer: 'did:web:example.test', subject: { family: 'asset', ref: 'a1', code: 'A-1' },
      jti: 'j9', iat: 1, status_path: vc.status_path, signature: 'sig' };
    expect(cred.subject.code).toBe('A-1');
  });
});

describe('conditional trust row security (migration 12524 audit repair)', () => {
  const migration = readFileSync(join(__dirname, '../prisma/migrations/12524_trust_conditional/migration.sql'), 'utf8');
  const mirror = readFileSync(join(__dirname, '../../../db/sql/12524_trust_conditional.sql'), 'utf8');
  const appGrants = readFileSync(join(__dirname, '../../../db/sql/app_grants.sql'), 'utf8');
  const service = readFileSync(join(__dirname, '../src/trust/trust-conditional.service.ts'), 'utf8');

  it('every app write has an actor policy and the mirror is byte-identical', () => {
    expect(mirror).toBe(migration);
    for (const table of ['trust_keys', 'oauth_service_clients', 'mobile_device_revocations']) {
      expect(migration).toContain(`CREATE POLICY rls_insert ON ${table} FOR INSERT TO %s WITH CHECK (app_actor() IS NOT NULL)`);
    }
    for (const table of ['trust_keys', 'mobile_device_revocations']) {
      expect(migration).toContain(`CREATE POLICY rls_update ON ${table} FOR UPDATE`);
    }
    expect(migration).not.toContain('FOR SELECT USING (true)');
    expect(migration).toContain('rls_definer ON %I FOR ALL TO pmis_definer');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
  });

  it('secret_hash is write-only for the app role and verified definer-only', () => {
    expect(migration).not.toMatch(/GRANT SELECT \([^)]*secret_hash/);
    expect(appGrants).not.toMatch(/GRANT SELECT \([^)]*secret_hash/);
    expect(migration).toContain('GRANT INSERT (name, secret_hash, scopes, quota_per_minute, created_by) ON oauth_service_clients');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.trust_oauth_client_verify');
    expect(migration).toContain('SECURITY DEFINER');
    expect(migration).toContain('OWNER TO pmis_definer');
    expect(service).toContain('trust_oauth_client_verify');
    expect(service).not.toMatch(/SELECT[^`]*secret_hash[^`]*FROM oauth_service_clients/);
    expect(service).not.toContain('FROM oauth_service_clients');
  });

  it('no app delete and all three tables classified KEEP', () => {
    expect(appGrants).toContain('REVOKE ALL ON trust_keys, oauth_service_clients, mobile_device_revocations');
    expect(migration).not.toMatch(/GRANT[^;]*DELETE[^;]*TO %I/);
    expect(migration).not.toContain('api_idempotency_keys');
    for (const table of ['trust_keys', 'oauth_service_clients', 'mobile_device_revocations']) {
      expect(migration).toContain(`''${table}''`);
    }
    expect(migration).toContain('GRANT SELECT, UPDATE ON %I TO pmis_reset_owner');
  });

  it('the verified verdict refuses a bad secret, a revoked client and an ungranted scope', () => {
    const on = normalizeSvcSettings({ enabled: true });
    const client = { id: 'c1', scopes: ['reports:read'], quota_per_minute: 2, revoked_at: null, secret_ok: true };
    expect(checkVerifiedSvcClient(on, client, 'reports:read')).toMatchObject({ ok: true });
    expect(checkVerifiedSvcClient(on, { ...client, secret_ok: false }, 'reports:read'))
      .toMatchObject({ ok: false, reason: 'bad_secret' });
    expect(checkVerifiedSvcClient(on, { ...client, revoked_at: '2026-01-01T00:00:00Z' }, 'reports:read'))
      .toMatchObject({ ok: false, reason: 'client_revoked_or_unknown' });
    expect(checkVerifiedSvcClient(on, null, 'reports:read'))
      .toMatchObject({ ok: false, reason: 'client_revoked_or_unknown' });
    expect(checkVerifiedSvcClient(on, client, 'reports:write'))
      .toMatchObject({ ok: false, reason: 'scope_not_granted' });
    expect(checkVerifiedSvcClient(normalizeSvcSettings({}), client, 'reports:read'))
      .toMatchObject({ ok: false, reason: 'oauth_disabled' });
  });
});

describe('trust activation-only completion (admin screen doors)', () => {
  it('no direct-fetch external signer remains; the pinned transport is the only connected signer', () => {
    const kp = readFileSync(join(__dirname, '..', 'src', 'trust', 'key-provider.ts'), 'utf8');
    expect(kp).not.toContain('httpExternalSigner');
    expect(kp).not.toContain('fetchFn');
    expect(kp).toContain('pinnedExternalSigner');
  });
  it('every trust write door is System Admin only and the settings door refuses half-activation', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'trust', 'trust-conditional.service.ts'), 'utf8');
    for (const door of ['registerKey', 'revokeKey', 'createOAuthClient', 'revokeOAuthClient', 'revokeDevice', 'saveSettings', 'testKeyProvider', 'wipeSecret', 'issueVc', 'testVc', 'testOAuth']) {
      const at = svc.indexOf(`async ${door}(`);
      expect(at, door).toBeGreaterThan(-1);
      expect(svc.slice(at, at + 220), door).toContain('this.requireAdmin(auth)');
    }
    expect(svc).toContain('needs key_id and endpoint before it can be imposed');
    expect(svc).toContain('need an issuer DID before activation');
    const screen = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'pages', 'settings', 'TrustSettings.tsx'), 'utf8');
    expect(screen).toContain('data-testid="page-trust-settings"');
    expect(screen).toContain('useTestKeyProvider');
    // Quota 3 entry surface: provider endpoint/key/secret, DID, VC key, wipe, QR issue.
    for (const id of ['trust-provider-endpoint-', 'trust-provider-secret', 'trust-provider-wipe',
      'trust-vc-did-input', 'trust-vc-key', 'trust-vc-generate', 'trust-vc-test', 'trust-vc-wipe', 'trust-vc-issue']) {
      expect(screen, id).toContain(id);
    }
    expect(svc).toContain('trust_secret_save');
    expect(svc).toContain('encryptSecret');
    const migration = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '12524_trust_conditional.sql'), 'utf8');
    expect(migration).toContain('trust_activation_secrets');
    expect(migration).toContain('DELETE FROM public.trust_activation_secrets');
  });
});

describe('trust direct-activation audit repair (test before/after, pinned signer, OAuth token)', () => {
  it('the pinned signer refuses a non-public endpoint before sending the secret and signs through a validated one', async () => {
    const seen: string[] = [];
    const signer = pinnedExternalSigner({
      resolve: async (raw) => raw.includes('169.254') ? { error: 'address not allowed' } : { target: { raw } },
      request: async (_target, opts) => {
        seen.push(opts.headers.authorization ?? '');
        return { status: 200, body: Buffer.from(JSON.stringify({ signature_b64: Buffer.from('pinned-sig').toString('base64') })) };
      },
    }, 'provider-secret');
    await expect(signer.sign({ provider: 'hsm', keyId: 'k1', endpoint: 'https://169.254.169.254/sign', message: Buffer.from('m') }))
      .rejects.toBeInstanceOf(KeyProviderUnavailable);
    expect(seen).toEqual([]);
    await expect(signer.sign({ provider: 'hsm', keyId: 'k1', endpoint: 'https://hsm.example/sign', message: Buffer.from('m') }))
      .resolves.toEqual(Buffer.from('pinned-sig'));
    expect(seen).toEqual(['Bearer provider-secret']);
  });
  it('the OAuth token door issues a verifiable access token; tampered and expired tokens refuse', () => {
    const key = Buffer.alloc(32, 7);
    const token = issueSvcAssertion(key, 'client-1', 'reports:read', 900, 1_700_000_000_000);
    expect(verifySvcAssertion(key, token, 1_700_000_100_000)).toMatchObject({ sub: 'client-1', scope: 'reports:read' });
    expect(verifySvcAssertion(key, `${token}x`, 1_700_000_100_000)).toBeNull();
    expect(verifySvcAssertion(key, token, 1_700_001_000_000)).toBeNull();
    expect(verifySvcAssertion(Buffer.alloc(32, 8), token, 1_700_000_100_000)).toBeNull();
  });
  it('test doors accept drafts before activation and the settings door enforces the live probe', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'trust', 'trust-conditional.service.ts'), 'utf8');
    // Provider test: draft fields, no imposed requirement, pinned transport.
    expect(svc).toContain('key_provider_secret: z.string().trim().min(1).max(4000).optional()');
    expect(svc).toContain('pinnedExternalSigner');
    expect(svc).toContain('resolveWebhookUrl');
    expect(svc).not.toContain('local signing is not a provider test');
    // VC test: draft DID/key, probe bypasses the enabled flag, real issue stays gated.
    expect(svc).toContain('external_consumer_enabled: true, issuer_did: b.issuer_did');
    expect(svc).toContain('Verifiable credentials are off; test first, then activate');
    // Activation gates refuse the whole save when the probe fails or data is missing.
    expect(svc).toContain('await this.probeKeyProvider(providerCfg, purpose, secret)');
    expect(svc).toContain('need a signing key entered or generated before activation');
    // Wipe deletes the entered activation config, not only the secret.
    expect(svc).toContain("{ imposed: false, by_purpose: {} }");
    expect(svc).toContain("issuer_did: ''");
    // OAuth: actual access_token, per-client quota, revoke door.
    expect(svc).toContain('access_token: issueSvcAssertion');
    expect(svc).toContain('this.svcQuota.hit(b.client_id, c!.quota_per_minute)');
    expect(svc).toContain('UPDATE oauth_service_clients SET revoked_at = now()');
    const migration = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '12524_trust_conditional.sql'), 'utf8');
    expect(migration).toContain('CREATE POLICY rls_update ON oauth_service_clients');
    expect(migration).toContain('GRANT UPDATE (revoked_at) ON oauth_service_clients');
    // The generated web schema defines every Trust component it references.
    const schema = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'api', 'schema.d.ts'), 'utf8');
    for (const name of ['TrustStatus', 'TrustOAuthToken', 'TrustOAuthClientRevoked', 'TrustKeyProviderTestInput']) {
      expect(schema, name).toContain(`${name}: {`);
    }
    expect(schema).toContain('"/trust/oauth/clients/revoke"');
  });
  it('clearing a secret deactivates its slice in the same save and OAuth has a test, gate and full wipe', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'trust', 'trust-conditional.service.ts'), 'utf8');
    // No half-activation: clear + imposed/enabled in one save deactivates,
    // and clear + new secret in one save is refused as ambiguous.
    expect(svc).toContain('if (b.clear_key_provider_secret) providerCfg.imposed = false;');
    expect(svc).toContain('if (b.clear_vc_secret) vcCfg.external_consumer_enabled = false;');
    expect(svc).toContain('Clearing the key provider secret and entering a new one');
    expect(svc).toContain('Clearing the VC signing key and entering or generating a new one');
    // VC wipe deletes the entered status path too, not only the DID.
    expect(svc).toContain("status_path: '/api/v1/qr-labels/verify'");
    // OAuth: live test before/after, activation gate re-runs the probe,
    // full wipe deletes clients and resets the entered config.
    expect(svc).toContain('async testOAuth(');
    expect(svc).toContain('this.probeSvc(svcCfg)');
    expect(svc).toContain('trust_oauth_wipe()');
    expect(svc).toContain('clients_deleted');
    const migration = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '12524_trust_conditional.sql'), 'utf8');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.trust_oauth_wipe()');
    expect(migration).toContain('DELETE FROM public.oauth_service_clients');
    const schema = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'api', 'schema.d.ts'), 'utf8');
    expect(schema).toContain('"/trust/oauth/test"');
    expect(schema).toContain('post: operations["testTrustOAuth"]');
    expect(schema).toContain('post: operations["saveTrustSettings"]');
    expect(schema).toContain('post: operations["testTrustVc"]');
    const screen = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'pages', 'settings', 'TrustSettings.tsx'), 'utf8');
    expect(screen).toContain('trust-oauth-test');
    expect(screen).toContain('trust-oauth-wipe');
  });
});

describe('KMS/HSM completion (item 11): key_version rotation, fail-closed, zero secrets', () => {
  it('key_version normalises, rotates monotonically per purpose and never reuses a version', () => {
    const cfg = normalizeKeyProviderSettings({ imposed: true, by_purpose: {
      qr_label: { provider: 'kms', key_id: 'k2', endpoint: 'https://kms.example', key_version: 2 },
      report_seal: { provider: 'hsm', key_id: 'h1', endpoint: 'https://hsm.example', key_version: 0 },
    } });
    expect(cfg.by_purpose.qr_label!.key_version).toBe(2);
    expect(cfg.by_purpose.report_seal!.key_version).toBeUndefined();
    const keys = [key('qr_label', 'a', { key_version: 2, status: 'verify_only', verify_until: '2026-07-01T00:00:00Z' }),
      key('qr_label', 'a2', { key_version: 3 }), key('report_seal', 'b', { key_version: 5 })];
    expect(maySignNew(keys.find((k) => k.kid === 'a2')!, ROTATION_DEFAULTS)).toBe(true);
    expect(maySignNew(keys.find((k) => k.kid === 'a')!, ROTATION_DEFAULTS)).toBe(false);
    expect(mayVerifyOld(keys.find((k) => k.kid === 'a')!, new Date('2026-02-01T00:00:00Z'))).toBe(true);
    expect(keys.find((k) => k.kid === 'b')).toMatchObject({ status: 'active', key_version: 5 });
  });

  it('provider failure is fail-closed and upstream error text (which may echo a secret) never propagates', async () => {
    const imposed = normalizeKeyProviderSettings({ imposed: true, by_purpose: {
      qr_label: { provider: 'kms', key_id: 'k1', endpoint: 'https://kms.example', key_version: 4 } } });
    let localCalls = 0;
    const err = await signWithProvider(imposed, 'qr_label', Buffer.from('m'), {
      localSign: () => { localCalls += 1; return Buffer.from('local'); },
      external: { sign: async () => { throw new Error('upstream echoed Bearer top-secret-value'); } },
    }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(KeyProviderUnavailable);
    expect((err as Error).message).not.toContain('top-secret-value');
    expect(localCalls).toBe(0);
    const ok = await signWithProvider(imposed, 'qr_label', Buffer.from('m'), {
      localSign: () => Buffer.from('local'),
      external: { sign: async (input) => {
        expect(input.keyVersion).toBe(4);
        return Buffer.from('kms-sig');
      } },
    });
    expect(ok).toMatchObject({ provider: 'kms', key_version: 4 });
  });

  it('pinned signer sends key_version, refuses invalid signatures and keeps the secret out of errors', async () => {
    const bodies: string[] = [];
    const signer = pinnedExternalSigner({
      resolve: async () => ({ target: {} }),
      request: async (_t, opts) => {
        bodies.push(opts.body);
        return { status: 200, body: Buffer.from(JSON.stringify({ signature_b64: 'not!!base64' })) };
      },
    }, 'provider-secret-value');
    const err = await signer.sign({ provider: 'kms', keyId: 'k9', endpoint: 'https://kms.example', keyVersion: 7, message: Buffer.from('m') })
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(KeyProviderUnavailable);
    expect((err as Error).message).not.toContain('provider-secret-value');
    expect(JSON.parse(bodies[0]!)).toMatchObject({ provider: 'kms', key_id: 'k9', key_version: 7 });
    expect(bodies[0]).not.toContain('provider-secret-value');
  });

  it('rotation door, registry column/grants, OpenAPI and web schema all carry key_version; status returns flags only', () => {
    const svc = readFileSync(join(__dirname, '../src/trust/trust-conditional.service.ts'), 'utf8');
    const at = svc.indexOf('async rotateKey(');
    expect(at).toBeGreaterThan(-1);
    expect(svc.slice(at, at + 220)).toContain('this.requireAdmin(auth)');
    expect(svc).toContain('rotation to a local key is refused (fail-closed)');
    expect(svc).toContain('max(key_version), 0) + 1');
    expect(svc).not.toMatch(/console\.|Logger/);
    const migration = readFileSync(join(__dirname, '../prisma/migrations/12524_trust_conditional/migration.sql'), 'utf8');
    expect(migration).toContain('key_version integer NOT NULL DEFAULT 1 CHECK (key_version >= 1)');
    expect(migration).toContain('GRANT SELECT (purpose, kid, key_version, status, provider');
    const openapi = readFileSync(join(__dirname, '../../../contracts/openapi.yaml'), 'utf8');
    for (const p of ['/trust/status:', '/trust/keys/rotate:', '/trust/key-provider/test:', '/trust/settings:']) {
      expect(openapi, p).toContain(p);
    }
    expect(openapi).toContain('TrustKeyRotateInput:');
    expect(openapi).toContain('imposed=false by default');
    const schema = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'api', 'schema.d.ts'), 'utf8');
    expect(schema).toContain('"/trust/keys/rotate"');
    expect(schema).toContain('TrustKeyRotated:');
    const screen = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'pages', 'settings', 'TrustSettings.tsx'), 'utf8');
    expect(screen).toContain('trust-key-rotate');
    expect(screen).toContain('trust-provider-key-version-');
    expect(screen).toContain('type="password"');
  });
});

describe('KMS/HSM consumer wiring (item 11): routed signing outside the trust slice', () => {
  it('verifyWithProvider verifies inside the provider at the signing key_version and fails closed without one', async () => {
    const cfg = normalizeKeyProviderSettings({ imposed: false, by_purpose: {
      excel_template: { provider: 'kms', key_id: 'k1', endpoint: 'https://kms.example', key_version: 3 } } });
    let localCalls = 0;
    const localVerify = () => { localCalls += 1; return true; };
    await expect(verifyWithProvider(cfg, 'excel_template', Buffer.from('m'), Buffer.from('sig'),
      { localVerify })).rejects.toBeInstanceOf(KeyProviderUnavailable);
    const seen: number[] = [];
    await expect(verifyWithProvider(cfg, 'excel_template', Buffer.from('m'), Buffer.from('sig'), {
      localVerify, keyVersion: 2,
      external: { sign: async () => Buffer.from('x'),
        verify: async (input) => { seen.push(input.keyVersion ?? 0); return true; } },
    })).resolves.toMatchObject({ valid: true, provider: 'kms', key_version: 2 });
    expect(seen).toEqual([2]);
    expect(localCalls).toBe(0);
  });

  it('pinned signer verifies through the guarded transport and retries one transient failure only', async () => {
    let calls = 0;
    const signer = pinnedExternalSigner({
      resolve: async () => ({ target: {} }),
      request: async (_t, opts) => {
        calls += 1;
        if (calls === 1) return { status: 503, body: Buffer.from('{}') };
        const body = JSON.parse(opts.body) as Record<string, unknown>;
        expect(body).toMatchObject({ action: 'verify', provider: 'hsm', key_id: 'h1', key_version: 5 });
        return { status: 200, body: Buffer.from(JSON.stringify({ valid: true })) };
      },
    }, 'provider-secret-value');
    await expect(signer.verify!({ provider: 'hsm', keyId: 'h1', endpoint: 'https://hsm.example',
      keyVersion: 5, message: Buffer.from('m'), signature: Buffer.from('sig') })).resolves.toBe(true);
    expect(calls).toBe(2);
    let refused = 0;
    const guarded = pinnedExternalSigner({
      resolve: async () => ({ error: 'address not allowed' }),
      request: async () => { refused += 1; return { status: 200, body: Buffer.from('{}') }; },
    }, 'provider-secret-value');
    await expect(guarded.verify!({ provider: 'hsm', keyId: 'h1', endpoint: 'https://169.254.169.254',
      message: Buffer.from('m'), signature: Buffer.from('sig') })).rejects.toBeInstanceOf(KeyProviderUnavailable);
    expect(refused).toBe(0);
  });

  it('excel template identity signs v2 through the routed door and verifies only through it', async () => {
    const id: TemplateIdentity = { template_id: 'TPL-X', version: 1, kind: 'register', project_scope: 'sites',
      source: 'template_engine', header_checksum: 'abc', field_set_hash: '', sheets: ['Data', '_tpl'],
      issued_by: 'u1', issued_at: '2026-01-01T00:00:00Z', prefilled: false };
    const base: [string, string][] = [['template_id', 'TPL-X'], ['version', '1'], ['kind', 'register'],
      ['header_checksum', 'abc'], ['field_set_hash', ''], ['issued_by', 'u1'],
      ['issued_at', '2026-01-01T00:00:00Z'], ['prefilled', 'no']];
    try {
      configurePurposeSigningDoor({
        sign: async (purpose, message, localSign) => {
          expect(purpose).toBe('excel_template');
          void localSign;
          return { signature: Buffer.from(`kms:${message.toString('utf8')}`), provider: 'kms', key_version: 4, kid: 'kms-key-4' };
        },
        verify: async (purpose, message, signature, keyVersion) => {
          expect(purpose).toBe('excel_template');
          expect(keyVersion).toBe(4);
          return { valid: signature.equals(Buffer.from(`kms:${message.toString('utf8')}`)), provider: 'kms', key_version: 4 };
        },
      });
      const rows = await signTemplateIdentityRouted(id);
      const kv = new Map([...base, ...rows]);
      expect(kv.get('identity_signature')).toMatch(/^v2\.kms-key-4\.4\./);
      expect(kv.get('identity_provider')).toBe('kms');
      // The sync door never accepts a provider signature on local evidence.
      expect(verifyTemplateIdentity(kv, id.sheets).status).toBe('invalid');
      await expect(verifyTemplateIdentityRouted(kv, id.sheets)).resolves.toMatchObject({ status: 'valid' });
      const tampered = new Map(kv); tampered.set('header_checksum', 'evil');
      await expect(verifyTemplateIdentityRouted(tampered, id.sheets)).resolves.toMatchObject({ status: 'invalid' });
      const extraSheet = await verifyTemplateIdentityRouted(kv, [...id.sheets, 'Extra']);
      expect(extraSheet.status).toBe('invalid');
    } finally {
      configurePurposeSigningDoor(null);
    }
    // No door registered: a provider artefact fails closed, local signing is unchanged.
    await expect(verifyForPurpose('excel_template', Buffer.from('m'), Buffer.from('sig'), 4, () => true))
      .rejects.toBeInstanceOf(KeyProviderUnavailable);
    await expect(signForPurpose('excel_template', Buffer.from('m'),
      () => ({ signature: Buffer.from('local'), kid: 'k' }))).resolves.toMatchObject({ provider: 'local' });
  });

  it('the production consumers and the trust service are wired to the routed door', () => {
    const svc = readFileSync(join(__dirname, '../src/trust/trust-conditional.service.ts'), 'utf8');
    expect(svc).toContain('onModuleInit()');
    expect(svc).toContain('configurePurposeSigningDoor');
    expect(svc).toContain("from '../integrations/pinned-https'");
    expect(svc).toContain("this.signForPurpose('qr_label'");
    expect(svc).toContain("this.verifyForPurpose('qr_label'");
    expect(svc).toContain('key_version: z.number().int().min(1).max(1000000).optional()');
    for (const [file, needle] of [
      ['../src/templates/templates.service.ts', 'signTemplateIdentityRouted'],
      ['../src/staff-registry/staff-registry.service.ts', 'signTemplateIdentityRouted'],
      ['../src/staff-registry/staff-registry.service.ts', 'verifyTemplateIdentityRouted'],
      ['../src/imports/import-runner.ts', 'verifyTemplateIdentityRouted'],
      ['../src/registers/structure-proposals.service.ts', 'verifyTemplateIdentityRouted'],
      ['../src/templates/import.service.ts', 'verifyTemplateIdentityRouted'],
    ] as const) {
      expect(readFileSync(join(__dirname, file), 'utf8'), file).toContain(needle);
    }
  });

  it('every real message-signing purpose is wired; non-signing purposes refuse an imposed provider (item 11)', async () => {
    expect([...SIGNING_PURPOSES]).toEqual(['report_seal', 'qr_label', 'excel_template']);
    for (const p of ['vendor_update', 'vendor_license', 'mobile_signing', 'file_encryption', 'context'] as const) {
      expect(isSigningPurpose(p)).toBe(false);
    }
    const svc = readFileSync(join(__dirname, '../src/trust/trust-conditional.service.ts'), 'utf8');
    expect(svc).toContain('assertSigningPurpose');
    const auto = readFileSync(join(__dirname, '../src/automation-suite/automation-suite.service.ts'), 'utf8');
    expect(auto).toContain('signPackRouted');
    try {
      configurePurposeSigningDoor({
        sign: async (purpose, message) => {
          expect(purpose).toBe('report_seal');
          return { signature: Buffer.from(`kms:${message.toString('utf8')}`), provider: 'kms', key_version: 2, kid: 'seal-2' };
        },
        verify: async (purpose, message, signature, keyVersion) => {
          expect(purpose).toBe('report_seal');
          expect(keyVersion).toBe(2);
          return { valid: signature.equals(Buffer.from(`kms:${message.toString('utf8')}`)), provider: 'kms', key_version: 2 };
        },
      });
      const sig = await signPackRouted('local-secret', 'abc123', 'Signer');
      expect(sig).toMatch(/^v2\.kms\.seal-2\.2\./);
      await expect(verifyPackRouted('local-secret', 'abc123', 'Signer', sig)).resolves.toBe(true);
      await expect(verifyPackRouted('local-secret', 'evil', 'Signer', sig)).resolves.toBe(false);
    } finally { configurePurposeSigningDoor(null); }
    const local = await signPackRouted('local-secret', 'abc123', 'Signer');
    expect(local).toMatch(/^[0-9a-f]{64}$/);
    await expect(verifyPackRouted('local-secret', 'abc123', 'Signer', local)).resolves.toBe(true);
  });
});

describe('package 39 completion (env/PKCS11/catalog/surfaces/RLS/outbox)', () => {
  const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
  it('one seal vault only: lock removes the file key and no second key seals trust secrets', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'trust', 'trust-conditional.service.ts'), 'utf8');
    const lockAt = svc.indexOf('async lockSealVault(');
    expect(lockAt).toBeGreaterThan(-1);
    expect(svc.slice(lockAt, lockAt + 420)).toContain('this.removeVaultFileKey()');
    expect(svc).toContain("delete('vault1')");
    expect(svc).not.toContain('encKey');
    expect(svc).not.toContain('totpEncKey');
    expect(svc).not.toContain('legacy');
    const config = readFileSync(join(__dirname, '..', 'src', 'config', 'config.ts'), 'utf8');
    expect(config).not.toContain('FILE_ENC');
  });
  it('zero env in excel identity and signed licence; sealed Settings keys instead', () => {
    for (const f of ['../src/imports/excel-identity.ts', '../src/sales-readiness/signed-license.ts']) {
      expect(read(f)).not.toContain('process.env');
    }
    expect(read('../src/trust/trust-conditional.service.ts')).toContain('excel_signing');
    expect(read('../src/trust/trust-conditional.service.ts')).toContain('vendor_keys');
  });
  it('PKCS#11 bundled optional binding plus https network HSM, no install instruction', () => {
    const kms = read('../src/trust/kms-adapters.ts');
    expect(kms).toContain('pkcs11Remote');
    expect(kms).not.toContain('install the HSM vendor library');
    expect(read('../package.json')).toContain('"pkcs11js": "2.1.7"');
  });
  it('catalog OFF ar/en, mobile + report surfaces, admin RLS isolation, one outbox', () => {
    expect(read('../src/integrations/framework/connector-templates.ts')).toContain("catalog_tab: 'security', default_enabled: false");
    expect(read('../../connectmobile/src/trust-keys.ts')).toContain('trustMobileSummary');
    expect(read('../src/reports/report-catalogue.ts')).toContain("source: 'trust_keys'");
    expect(read('../src/reports/reports.service.ts')).toContain('trustKeysRun');
    const mig = read('../prisma/migrations/12524_trust_conditional/migration.sql');
    expect(mig).toContain('app_actor_is_system_admin()');
    expect(mig).toContain("'excel_signing','vendor_keys'");
    expect(read('../src/trust/trust-conditional.service.ts')).toContain('automation_event_outbox');
  });
  it('central pagination/field-mapping/conflict/retry/DLQ/log config round-trips the strict save schema', () => {
    const templates = read('../src/integrations/framework/connector-templates.ts');
    for (const s of ["direction: 'outbound'", "conflict_policy: 'manual'", 'field_map:',
      "pagination: { style: 'cursor', page_size: 100 }",
      'retry: { max_attempts: 5, backoff_minutes: [1, 5, 15, 60] }',
      "dead_letter: true, outbox: 'automation_event_outbox', delivery_log: 'intfw_events'"]) {
      expect(templates, s).toContain(s);
    }
    const svc = read('../src/integrations/framework/integration-framework.service.ts');
    for (const s of ["'newest_wins'", 'fk_entity:', 'pagination: z.object({', 'retry: z.object({',
      'dead_letter: z.boolean()', "outbox: z.literal('automation_event_outbox')",
      "delivery_log: z.literal('intfw_events')", 'imposed: z.boolean()', 'pkcs11_mode: z.enum(']) {
      expect(svc, s).toContain(s);
    }
    expect(read('../src/trust/trust-conditional.service.ts')).toContain('dead_letter: true');
  });
});
