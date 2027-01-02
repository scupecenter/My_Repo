import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { nativeKeySigner, nativeKeyWrapper, parseKeyProviderSecret } from '../src/trust/kms-adapters';
import type { PinnedTransport } from '../src/trust/key-provider';

type Call = { url: string; headers: Record<string, string>; body: string };
function transport(handler: (url: string, body: string, headers: Record<string, string>) => { status: number; json: unknown }) {
  const calls: Call[] = [];
  const t: PinnedTransport = {
    resolve: async (raw: string) => ({ target: raw }),
    request: async (target: unknown, opts: { method: string; headers: Record<string, string>; body: string }) => {
      const url = String(target);
      calls.push({ url, headers: opts.headers, body: opts.body });
      const r = handler(url, opts.body, opts.headers);
      return { status: r.status, body: Buffer.from(JSON.stringify(r.json)) };
    },
  };
  return { t, calls };
}

describe('native KMS/HSM adapters (package 39)', () => {
  it('AWS KMS signs with SigV4 and verifies, no intermediary payload', async () => {
    const { t, calls } = transport((_u, body) => body.includes('Signature')
      ? { status: 200, json: { SignatureValid: true } }
      : { status: 200, json: { Signature: Buffer.from('aws-sig').toString('base64') } });
    const signer = nativeKeySigner(t, JSON.stringify({ access_key_id: 'AKID', secret_access_key: 's3cr3t', region: 'eu-west-1' }));
    const sig = await signer.sign({ provider: 'aws_kms', keyId: 'key-1', endpoint: 'https://kms.eu-west-1.amazonaws.com', message: Buffer.from('hello') });
    expect(sig.toString()).toBe('aws-sig');
    expect(calls[0]!.headers['x-amz-target']).toBe('TrentService.Sign');
    expect(calls[0]!.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\//);
    expect(calls[0]!.body).not.toContain('s3cr3t');
    await expect(signer.verify!({ provider: 'aws_kms', keyId: 'key-1', endpoint: 'https://kms.eu-west-1.amazonaws.com', message: Buffer.from('hello'), signature: sig })).resolves.toBe(true);
  });

  it('Azure Key Vault gets an OAuth token then signs the SHA-256 digest', async () => {
    const { t, calls } = transport((url) => url.includes('login.microsoftonline.com')
      ? { status: 200, json: { access_token: 'tok' } }
      : url.includes('/verify')
        ? { status: 200, json: { value: true } }
        : { status: 200, json: { value: Buffer.from('az-sig').toString('base64url') } });
    const signer = nativeKeySigner(t, JSON.stringify({ tenant_id: 'ten', client_id: 'cid', client_secret: 'cs' }));
    const sig = await signer.sign({ provider: 'azure_key_vault', keyId: 'signing-key/abc', endpoint: 'https://vault.vault.azure.net', message: Buffer.from('hello') });
    expect(sig.toString()).toBe('az-sig');
    const signBody = JSON.parse(calls[1]!.body) as { alg: string; value: string };
    expect(signBody.alg).toBe('RS256');
    expect(Buffer.from(signBody.value, 'base64url')).toEqual(createHash('sha256').update('hello').digest());
    await expect(signer.verify!({ provider: 'azure_key_vault', keyId: 'signing-key/abc', endpoint: 'https://vault.vault.azure.net', message: Buffer.from('hello'), signature: sig })).resolves.toBe(true);
  });

  it('GCP KMS exchanges a service-account JWT, signs the digest and verifies with the public key', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
    const digest = createHash('sha256').update('hello').digest();
    const realSig = cryptoSign('sha256', Buffer.from('hello'), privateKey);
    const { t, calls } = transport((url, body) => {
      if (url.includes('oauth2.googleapis.com')) return { status: 200, json: { access_token: 'gtok' } };
      if (url.includes(':asymmetricSign')) {
        expect(JSON.parse(body)).toEqual({ digest: { sha256: digest.toString('base64') } });
        return { status: 200, json: { signature: realSig.toString('base64') } };
      }
      return { status: 200, json: { pem: pubPem, algorithm: 'RSA_SIGN_PKCS1_2048_SHA256' } };
    });
    const signer = nativeKeySigner(t, JSON.stringify({ client_email: 'svc@proj.iam.gserviceaccount.com', private_key: pem }));
    const keyId = 'projects/p/locations/eu/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1';
    const sig = await signer.sign({ provider: 'gcp_kms', keyId, endpoint: 'https://cloudkms.googleapis.com', message: Buffer.from('hello') });
    expect(sig).toEqual(realSig);
    expect(calls[0]!.body).toContain('grant_type=');
    await expect(signer.verify!({ provider: 'gcp_kms', keyId, endpoint: 'https://cloudkms.googleapis.com', message: Buffer.from('hello'), signature: sig })).resolves.toBe(true);
    await expect(signer.verify!({ provider: 'gcp_kms', keyId, endpoint: 'https://cloudkms.googleapis.com', message: Buffer.from('tampered'), signature: sig })).resolves.toBe(false);
  });

  it('Vault transit signs and verifies with the sealed token only in the header', async () => {
    const { t, calls } = transport((url) => url.includes('/verify/')
      ? { status: 200, json: { data: { valid: true } } }
      : { status: 200, json: { data: { signature: `vault:v2:${Buffer.from('v-sig').toString('base64')}` } } });
    const signer = nativeKeySigner(t, JSON.stringify({ token: 'hvs.secret' }));
    const sig = await signer.sign({ provider: 'vault', keyId: 'signing', endpoint: 'https://vault.example:8200', keyVersion: 2, message: Buffer.from('hello') });
    expect(sig.toString()).toBe('v-sig');
    expect(calls[0]!.headers['x-vault-token']).toBe('hvs.secret');
    expect(calls[0]!.body).not.toContain('hvs.secret');
    await expect(signer.verify!({ provider: 'vault', keyId: 'signing', endpoint: 'https://vault.example:8200', keyVersion: 2, message: Buffer.from('hello'), signature: sig })).resolves.toBe(true);
    expect(JSON.parse(calls[1]!.body).signature).toBe(`vault:v2:${Buffer.from('v-sig').toString('base64')}`);
  });

  it('ARC-06 seal key wraps and unwraps through Vault transit; pkcs11 wrap is refused by name', async () => {
    const sealKey = Buffer.alloc(32, 7);
    const { t, calls } = transport((url, body) => url.includes('/encrypt/')
      ? { status: 200, json: { data: { ciphertext: `vault:v1:${Buffer.from(JSON.parse(body).plaintext, 'base64').toString('base64')}` } } }
      : { status: 200, json: { data: { plaintext: sealKey.toString('base64') } } });
    const wrapper = nativeKeyWrapper(t, JSON.stringify({ token: 'hvs.secret' }));
    const wrapped = await wrapper.wrap({ provider: 'vault', keyId: 'seal', endpoint: 'https://vault.example:8200', plain: sealKey });
    expect(wrapped.toString('utf8')).toMatch(/^vault:v1:/);
    const opened = await wrapper.unwrap({ provider: 'vault', keyId: 'seal', endpoint: 'https://vault.example:8200', wrapped });
    expect(opened).toEqual(sealKey);
    expect(calls[0]!.headers['x-vault-token']).toBe('hvs.secret');
    await expect(wrapper.wrap({ provider: 'pkcs11', keyId: 'label', endpoint: 'local', plain: sealKey }))
      .rejects.toThrow(/cannot wrap\/unwrap the seal key/);
  });

  it('PKCS#11 without the native module fails closed; secret parsing never echoes values', async () => {
    const { t } = transport(() => ({ status: 200, json: {} }));
    const signer = nativeKeySigner(t, JSON.stringify({ pin: '1234' }));
    await expect(signer.sign({ provider: 'pkcs11', keyId: 'label', endpoint: '/usr/lib/libpkcs11.so', message: Buffer.from('m') }))
      .rejects.toThrow(/PKCS#11/);
    expect(parseKeyProviderSecret('plain-token')).toEqual({ token: 'plain-token' });
    expect(() => parseKeyProviderSecret('{bad')).toThrow(/JSON/);
  });
});
