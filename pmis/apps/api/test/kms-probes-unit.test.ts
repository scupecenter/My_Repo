import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  KeyProviderUnavailable, normalizeKeyProviderSettings, pinnedExternalSigner,
  signWithProvider, verifyWithProvider, type PinnedTransport,
} from '../src/trust/key-provider';
import {
  nativeKeySigner, nativeKeyWrapper, parseKeyProviderSecret,
  pkcs11LibraryFor, resolvePkcs11Target,
} from '../src/trust/kms-adapters';

/**
 * GAP-4682-UNCOVERED (live key-provider / KMS probes): every provider the
 * probe can sign+verify through — AWS KMS, Azure Key Vault, GCP KMS, Vault
 * transit, PKCS#11 network HSM and the generic pinned signer — plus the
 * seal-key wrap/unwrap doors, exercised at the pinned-transport seam.
 * Signing, SigV4, JWT assertion and digesting run for real; the transport
 * answers are scripted per provider. Fail-closed paths are asserted by name:
 * a failed probe never falls back to a local key. No network.
 */
interface Call { url: string; method: string; headers: Record<string, string>; body: string }
type Answer = { status: number; json?: unknown; raw?: string } | 'throw';

function transport(handler: (call: Call, n: number) => Answer, resolveError = false) {
  const calls: Call[] = [];
  const t: PinnedTransport = {
    resolve: async (raw: string) => (resolveError ? { error: 'refused' } : { target: raw }),
    request: async (target: unknown, opts: { method: string; headers: Record<string, string>; body: string }) => {
      const call: Call = { url: String(target), method: opts.method, headers: opts.headers, body: opts.body };
      calls.push(call);
      const a = handler(call, calls.length);
      if (a === 'throw') throw new Error('transport down');
      return { status: a.status, body: Buffer.from(a.raw ?? JSON.stringify(a.json ?? {})) };
    },
  };
  return { t, calls };
}

const MSG = Buffer.from('probe-message');
const AWS_SECRET = JSON.stringify({ access_key_id: 'AKID', secret_access_key: 's3cr3t', session_token: 'sess' });
const AZ_SECRET = JSON.stringify({ tenant_id: 'ten', client_id: 'cid', client_secret: 'cs' });
const GCP_KEY = 'projects/p/locations/eu/keyRings/r/cryptoKeys/k/cryptoKeyVersions/3';

describe('key-provider secret + PKCS#11 target parsing (GAP-4682-UNCOVERED)', () => {
  it('parses plain token, JSON object (string fields only) and empties', () => {
    expect(parseKeyProviderSecret(null)).toEqual({});
    expect(parseKeyProviderSecret('  ')).toEqual({});
    expect(parseKeyProviderSecret('plain-token')).toEqual({ token: 'plain-token' });
    expect(parseKeyProviderSecret('{"a":"1","b":2,"c":""}')).toEqual({ a: '1' });
    expect(() => parseKeyProviderSecret('[1]')).toThrow(KeyProviderUnavailable);
    expect(() => parseKeyProviderSecret('{bad')).toThrow(/not valid JSON/);
  });

  it('shipped library profiles resolve per platform; typed paths are refused', () => {
    expect(pkcs11LibraryFor('softhsm', 'linux')).toContain('libsofthsm2');
    expect(pkcs11LibraryFor('opensc', 'darwin')).toContain('opensc-pkcs11');
    expect(() => pkcs11LibraryFor('cloudhsm', 'darwin')).toThrow(/not shipped/);
    expect(() => pkcs11LibraryFor('', 'linux')).toThrow(/not shipped/);
    expect(resolvePkcs11Target('https://hsm.example.test/pkcs11', {})).toEqual({ kind: 'remote', endpoint: 'https://hsm.example.test/pkcs11' });
    expect(resolvePkcs11Target('local', { library_profile: 'yubihsm' }).kind).toBe('local');
    expect(() => resolvePkcs11Target('/usr/lib/evil.so', {})).toThrow(/typed server library path is refused/);
  });

  it('normalizeKeyProviderSettings keeps only known providers and sane fields', () => {
    const out = normalizeKeyProviderSettings({
      imposed: true,
      by_purpose: {
        report_seal: { provider: 'aws_kms', key_id: 'k', endpoint: 'https://kms.example', key_version: 2, region: 'eu-west-1', algorithm: 'RSASSA_PKCS1_V1_5_SHA_256' },
        bogus: { provider: 'nope' },
        qr_label: { provider: 'vault', key_version: -1, region: 'NOWHERE' },
      },
    });
    expect(out.imposed).toBe(true);
    expect(out.by_purpose.report_seal).toMatchObject({ provider: 'aws_kms', key_version: 2, region: 'eu-west-1' });
    expect(out.by_purpose.bogus).toBeUndefined();
    expect(out.by_purpose.qr_label).toMatchObject({ provider: 'vault', key_version: undefined, region: undefined });
    expect(normalizeKeyProviderSettings('junk')).toEqual({ imposed: false, by_purpose: {} });
  });
});

describe('native KMS probe failures fail closed (GAP-4682-UNCOVERED)', () => {
  it('AWS: missing credential fields, missing signature, non-2xx, guard refusal', async () => {
    const ok = transport(() => ({ status: 200, json: {} }));
    await expect(nativeKeySigner(ok.t, '{}').sign({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', message: MSG }))
      .rejects.toThrow(/needs access_key_id/);
    await expect(nativeKeySigner(ok.t, AWS_SECRET).sign({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', message: MSG }))
      .rejects.toThrow(/without a signature/);
    const denied = transport(() => ({ status: 403, json: {} }));
    await expect(nativeKeySigner(denied.t, AWS_SECRET).verify!({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', message: MSG, signature: MSG }))
      .rejects.toThrow(/answered 403/);
    const guarded = transport(() => ({ status: 200, json: {} }), true);
    await expect(nativeKeySigner(guarded.t, AWS_SECRET).sign({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', message: MSG }))
      .rejects.toThrow(/refused by the outbound guard/);
  });

  it('AWS: one retry on 503 / transport throw, then success; unreachable after two', async () => {
    const sig = Buffer.from('aws-sig').toString('base64');
    const flaky = transport((_c, n) => (n === 1 ? { status: 503, json: {} } : { status: 200, json: { Signature: sig } }));
    await expect(nativeKeySigner(flaky.t, AWS_SECRET).sign({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example/', region: 'eu-west-1', message: MSG }))
      .resolves.toEqual(Buffer.from('aws-sig'));
    expect(flaky.calls).toHaveLength(2);
    expect(flaky.calls[0]!.headers['x-amz-security-token']).toBe('sess');
    const down = transport(() => 'throw');
    await expect(nativeKeySigner(down.t, AWS_SECRET).sign({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', message: MSG }))
      .rejects.toThrow(/unreachable; signing stops without local fallback/);
    expect(down.calls).toHaveLength(2);
    const garbage = transport(() => ({ status: 200, raw: 'not json' }));
    await expect(nativeKeySigner(garbage.t, AWS_SECRET).sign({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', message: MSG }))
      .rejects.toThrow(/without a valid JSON body/);
  });

  it('Azure: token without access_token, sign without value, verify false', async () => {
    const noToken = transport(() => ({ status: 200, json: {} }));
    await expect(nativeKeySigner(noToken.t, AZ_SECRET).sign({ provider: 'azure_key_vault', keyId: 'k', endpoint: 'https://v.example', message: MSG }))
      .rejects.toThrow(/carried no access token/);
    const noValue = transport((c) => (c.url.includes('login.microsoftonline.com')
      ? { status: 200, json: { access_token: 'tok' } } : { status: 200, json: {} }));
    await expect(nativeKeySigner(noValue.t, AZ_SECRET).sign({ provider: 'azure_key_vault', keyId: 'k', endpoint: 'https://v.example', message: MSG }))
      .rejects.toThrow(/without a signature/);
    const falseVerdict = transport((c) => (c.url.includes('login.microsoftonline.com')
      ? { status: 200, json: { access_token: 'tok' } } : { status: 200, json: { value: false } }));
    await expect(nativeKeySigner(falseVerdict.t, AZ_SECRET).verify!({ provider: 'azure_key_vault', keyId: 'k/v1', endpoint: 'https://v.example', message: MSG, signature: MSG }))
      .resolves.toBe(false);
    expect(falseVerdict.calls[1]!.url).toContain('/keys/k/v1/verify?api-version=7.4');
  });

  it('GCP: bad key path, unusable private key, missing signature/public key', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const secret = JSON.stringify({ client_email: 'svc@p.iam.gserviceaccount.com', private_key: pem });
    const ok = transport((c) => (c.url.includes('oauth2') ? { status: 200, json: { access_token: 'g' } } : { status: 200, json: {} }));
    await expect(nativeKeySigner(ok.t, secret).sign({ provider: 'gcp_kms', keyId: 'just-a-name', endpoint: 'https://cloudkms.example', message: MSG }))
      .rejects.toThrow(/full cryptoKeyVersions resource name/);
    await expect(nativeKeySigner(ok.t, secret).sign({ provider: 'gcp_kms', keyId: GCP_KEY, endpoint: 'https://cloudkms.example', message: MSG }))
      .rejects.toThrow(/without a signature/);
    await expect(nativeKeySigner(ok.t, secret).verify!({ provider: 'gcp_kms', keyId: GCP_KEY, endpoint: 'https://cloudkms.example', message: MSG, signature: MSG }))
      .rejects.toThrow(/without a public key/);
    const badPem = transport((c) => (c.url.includes('oauth2')
      ? { status: 200, json: { access_token: 'g' } } : { status: 200, json: { pem: 'not a pem' } }));
    await expect(nativeKeySigner(badPem.t, secret).verify!({ provider: 'gcp_kms', keyId: GCP_KEY, endpoint: 'https://cloudkms.example', message: MSG, signature: MSG }))
      .rejects.toThrow(/public key cannot verify/);
    const badKey = JSON.stringify({ client_email: 'svc@p.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' });
    await expect(nativeKeySigner(ok.t, badKey).sign({ provider: 'gcp_kms', keyId: GCP_KEY, endpoint: 'https://cloudkms.example', message: MSG }))
      .rejects.toThrow(/cannot sign/);
  });

  it('Vault: missing token, no data object, malformed signature, verify false', async () => {
    const ok = transport(() => ({ status: 200, json: { data: {} } }));
    await expect(nativeKeySigner(ok.t, '{}').sign({ provider: 'vault', keyId: 'k', endpoint: 'https://vault.example', message: MSG }))
      .rejects.toThrow(/needs vault_token/);
    await expect(nativeKeySigner(ok.t, 'hvs.tok').sign({ provider: 'vault', keyId: 'k', endpoint: 'https://vault.example', message: MSG }))
      .rejects.toThrow(/without a signature/);
    const noData = transport(() => ({ status: 200, json: {} }));
    await expect(nativeKeySigner(noData.t, 'hvs.tok').verify!({ provider: 'vault', keyId: 'k', endpoint: 'https://vault.example', message: MSG, signature: MSG }))
      .rejects.toThrow(/without a data object/);
    const falseVerdict = transport(() => ({ status: 200, json: { data: { valid: false } } }));
    await expect(nativeKeySigner(falseVerdict.t, JSON.stringify({ token: 'hvs.tok', namespace: 'ns1' }))
      .verify!({ provider: 'vault', keyId: 'k', endpoint: 'https://vault.example/', message: MSG, signature: MSG }))
      .resolves.toBe(false);
    expect(falseVerdict.calls[0]!.headers['x-vault-namespace']).toBe('ns1');
  });

  it('PKCS#11 network HSM: sign + verify probe, PIN in header only, named refusals', async () => {
    const sig = Buffer.from('hsm-sig');
    const { t, calls } = transport((c) => {
      const body = JSON.parse(c.body) as { action: string };
      return body.action === 'sign'
        ? { status: 200, json: { signature_b64: sig.toString('base64') } }
        : { status: 200, json: { valid: true } };
    });
    const signer = nativeKeySigner(t, JSON.stringify({ pin: '97531' }));
    const input = { provider: 'pkcs11' as const, keyId: 'seal-label', endpoint: 'https://hsm.example.test/pkcs11', message: MSG };
    await expect(signer.sign(input)).resolves.toEqual(sig);
    await expect(signer.verify!({ ...input, signature: sig })).resolves.toBe(true);
    expect(calls[0]!.headers['x-pkcs11-pin']).toBe('97531');
    expect(calls[0]!.body).not.toContain('97531');
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ mechanism: 'CKM_SHA256_RSA_PKCS', key_label: 'seal-label' });
    const empty = transport(() => ({ status: 200, json: {} }));
    await expect(nativeKeySigner(empty.t, '{}').sign(input)).rejects.toThrow(/without a signature/);
    await expect(nativeKeySigner(empty.t, '{}').verify!({ ...input, signature: sig })).rejects.toThrow(/without a valid verdict/);
  });

  it('generic kinds are refused by the native signer (no silent downgrade)', async () => {
    const { t } = transport(() => ({ status: 200, json: {} }));
    const signer = nativeKeySigner(t, 'tok');
    await expect(signer.sign({ provider: 'hsm', keyId: 'k', endpoint: 'https://hsm.example', message: MSG }))
      .rejects.toThrow(/not a native KMS adapter/);
    await expect(signer.verify!({ provider: 'kms', keyId: 'k', endpoint: 'https://kms.example', message: MSG, signature: MSG }))
      .rejects.toThrow(/not a native KMS adapter/);
  });
});

describe('seal-key wrap/unwrap per provider (GAP-4682-UNCOVERED)', () => {
  const SEAL = Buffer.alloc(32, 9);
  it('AWS Encrypt/Decrypt round-trips the blob with SigV4 targets', async () => {
    const { t, calls } = transport((c) => (c.headers['x-amz-target'] === 'TrentService.Encrypt'
      ? { status: 200, json: { CiphertextBlob: Buffer.from('wrapped').toString('base64') } }
      : { status: 200, json: { Plaintext: SEAL.toString('base64') } }));
    const w = nativeKeyWrapper(t, AWS_SECRET);
    const wrapped = await w.wrap({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', plain: SEAL });
    expect(wrapped).toEqual(Buffer.from('wrapped'));
    await expect(w.unwrap({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', wrapped })).resolves.toEqual(SEAL);
    expect(calls.map((c) => c.headers['x-amz-target'])).toEqual(['TrentService.Encrypt', 'TrentService.Decrypt']);
    const empty = transport(() => ({ status: 200, json: {} }));
    await expect(nativeKeyWrapper(empty.t, AWS_SECRET).wrap({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', plain: SEAL }))
      .rejects.toThrow(/without a ciphertext blob/);
    await expect(nativeKeyWrapper(empty.t, AWS_SECRET).unwrap({ provider: 'aws_kms', keyId: 'k', endpoint: 'https://kms.example', wrapped }))
      .rejects.toThrow(/without plaintext/);
  });

  it('Azure encrypt/decrypt uses RSA-OAEP-256 and base64url values', async () => {
    const { t, calls } = transport((c) => {
      if (c.url.includes('login.microsoftonline.com')) return { status: 200, json: { access_token: 'tok' } };
      return c.url.includes('/encrypt')
        ? { status: 200, json: { value: Buffer.from('wrapped').toString('base64url') } }
        : { status: 200, json: { value: SEAL.toString('base64url') } };
    });
    const w = nativeKeyWrapper(t, AZ_SECRET);
    const wrapped = await w.wrap({ provider: 'azure_key_vault', keyId: 'seal-key', endpoint: 'https://v.example', plain: SEAL });
    expect(wrapped).toEqual(Buffer.from('wrapped'));
    await expect(w.unwrap({ provider: 'azure_key_vault', keyId: 'seal-key', endpoint: 'https://v.example', wrapped })).resolves.toEqual(SEAL);
    expect(JSON.parse(calls[1]!.body).alg).toBe('RSA-OAEP-256');
  });

  it('GCP encrypt/decrypt strips the key version and round-trips', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const secret = JSON.stringify({ client_email: 'svc@p.iam.gserviceaccount.com', private_key: pem });
    const { t, calls } = transport((c) => {
      if (c.url.includes('oauth2')) return { status: 200, json: { access_token: 'g' } };
      return c.url.includes(':encrypt')
        ? { status: 200, json: { ciphertext: Buffer.from('wrapped').toString('base64') } }
        : { status: 200, json: { plaintext: SEAL.toString('base64') } };
    });
    const w = nativeKeyWrapper(t, secret);
    const wrapped = await w.wrap({ provider: 'gcp_kms', keyId: GCP_KEY, endpoint: 'https://cloudkms.example', plain: SEAL });
    await expect(w.unwrap({ provider: 'gcp_kms', keyId: GCP_KEY, endpoint: 'https://cloudkms.example', wrapped })).resolves.toEqual(SEAL);
    expect(calls[1]!.url).toContain('/cryptoKeys/k:encrypt');
    expect(calls[1]!.url).not.toContain('cryptoKeyVersions');
  });

  it('Vault wrap failures and non-wrapping providers are refused by name', async () => {
    const empty = transport(() => ({ status: 200, json: { data: {} } }));
    const w = nativeKeyWrapper(empty.t, 'hvs.tok');
    await expect(w.wrap({ provider: 'vault', keyId: 'seal', endpoint: 'https://vault.example', plain: SEAL }))
      .rejects.toThrow(/without a ciphertext/);
    await expect(w.unwrap({ provider: 'vault', keyId: 'seal', endpoint: 'https://vault.example', wrapped: Buffer.from('vault:v1:x') }))
      .rejects.toThrow(/without plaintext/);
    for (const provider of ['pkcs11', 'hsm', 'kms']) {
      await expect(w.wrap({ provider, keyId: 'k', endpoint: 'https://x.example', plain: SEAL }))
        .rejects.toThrow(/cannot wrap\/unwrap the seal key/);
      await expect(w.unwrap({ provider, keyId: 'k', endpoint: 'https://x.example', wrapped: SEAL }))
        .rejects.toThrow(/cannot wrap\/unwrap the seal key/);
    }
  });
});

describe('generic pinned signer + provider dispatch (GAP-4682-UNCOVERED)', () => {
  it('generic signer: sign/verify, secret header, one 502 retry, strict signature shape', async () => {
    const sig = Buffer.from('generic-sig');
    const { t, calls } = transport((c, n) => {
      if (n === 1) return { status: 502, json: {} };
      const body = JSON.parse(c.body) as { action: string };
      return body.action === 'sign'
        ? { status: 200, json: { signature_b64: sig.toString('base64') } }
        : { status: 200, json: { valid: true } };
    });
    const signer = pinnedExternalSigner(t, 'bearer-secret');
    const input = { provider: 'hsm' as const, keyId: 'k1', endpoint: 'https://hsm.example/sign', keyVersion: 4, message: MSG };
    await expect(signer.sign(input)).resolves.toEqual(sig);
    await expect(signer.verify!({ ...input, signature: sig })).resolves.toBe(true);
    expect(calls[0]!.headers.authorization).toBe('Bearer bearer-secret');
    expect(JSON.parse(calls[1]!.body)).toMatchObject({ action: 'sign', provider: 'hsm', key_id: 'k1', key_version: 4 });
    const bad = transport(() => ({ status: 200, json: { signature_b64: '!!!not-base64!!!' } }));
    await expect(pinnedExternalSigner(bad.t).sign(input)).rejects.toThrow(/without a valid signature/);
    const denied = transport(() => ({ status: 401, json: {} }));
    await expect(pinnedExternalSigner(denied.t).verify!({ ...input, signature: sig })).rejects.toThrow(/answered 401/);
    expect(denied.calls).toHaveLength(1);
    const guarded = transport(() => ({ status: 200, json: {} }), true);
    await expect(pinnedExternalSigner(guarded.t).sign(input)).rejects.toThrow(/refused by the outbound guard/);
  });

  it('signWithProvider: local, imposed-local refusal, missing wiring, fail-closed', async () => {
    const localSign = (m: Buffer) => Buffer.from(`local:${m.toString()}`);
    await expect(signWithProvider({ imposed: false, by_purpose: {} }, 'report_seal', MSG, { localSign }))
      .resolves.toMatchObject({ provider: 'local' });
    await expect(signWithProvider(
      { imposed: true, by_purpose: { report_seal: { provider: 'local' } } }, 'report_seal', MSG, { localSign }))
      .rejects.toThrow(/imposed but purpose report_seal is set to local/);
    const imposed = { imposed: true, by_purpose: { report_seal: { provider: 'aws_kms' as const, key_id: 'k', endpoint: 'https://kms.example', key_version: 7 } } };
    await expect(signWithProvider(imposed, 'report_seal', MSG, { localSign }))
      .rejects.toThrow(/is not connected; signing stops/);
    await expect(signWithProvider(
      { imposed: true, by_purpose: { report_seal: { provider: 'aws_kms' as const } } }, 'report_seal', MSG, { localSign }))
      .rejects.toThrow(/needs key_id and endpoint/);
    const failing = { sign: async () => { throw new Error('provider down'); } };
    await expect(signWithProvider(imposed, 'report_seal', MSG, { localSign, external: failing }))
      .rejects.toThrow(/failed; signing stops without local fallback/);
    const working = { sign: async () => Buffer.from('ext-sig') };
    await expect(signWithProvider(imposed, 'report_seal', MSG, { localSign, external: working }))
      .resolves.toEqual({ signature: Buffer.from('ext-sig'), provider: 'aws_kms', key_version: 7 });
  });

  it('verifyWithProvider: external even when not imposed, version override, fail-closed', async () => {
    const localVerify = () => true;
    await expect(verifyWithProvider({ imposed: false, by_purpose: {} }, 'qr_label', MSG, MSG, { localVerify }))
      .resolves.toMatchObject({ valid: true, provider: 'local' });
    await expect(verifyWithProvider(
      { imposed: true, by_purpose: { qr_label: { provider: 'local' } } }, 'qr_label', MSG, MSG, { localVerify }))
      .rejects.toThrow(/imposed but purpose qr_label is set to local/);
    const cfg = { imposed: false, by_purpose: { qr_label: { provider: 'vault' as const, key_id: 'k', endpoint: 'https://vault.example', key_version: 2 } } };
    await expect(verifyWithProvider(cfg, 'qr_label', MSG, MSG, { localVerify }))
      .rejects.toThrow(/is not connected; verification stops/);
    let seenVersion: number | undefined;
    const external = {
      sign: async () => Buffer.from('s'),
      verify: async (i: { keyVersion?: number }) => { seenVersion = i.keyVersion; return true; },
    };
    await expect(verifyWithProvider(cfg, 'qr_label', MSG, MSG, { localVerify, external, keyVersion: 1 }))
      .resolves.toEqual({ valid: true, provider: 'vault', key_version: 1 });
    expect(seenVersion).toBe(1);
    const failing = { sign: async () => Buffer.from('s'), verify: async () => { throw new Error('down'); } };
    await expect(verifyWithProvider(cfg, 'qr_label', MSG, MSG, { localVerify, external: failing }))
      .rejects.toThrow(/failed; verification stops without local fallback/);
  });
});
