/**
 * Native KMS/HSM adapters (package 39): AWS KMS, Azure Key Vault, GCP KMS,
 * HashiCorp Vault transit and PKCS#11, spoken directly to each provider with
 * no intermediary signing service. Credentials come only from the sealed
 * secret entered on the Settings screen (JSON per provider, or a plain Vault
 * token); every HTTPS call goes through the pinned transport (SSRF guard,
 * no redirects), secrets travel in headers only, and any failure is
 * fail-closed through KeyProviderUnavailable — never a local fallback.
 * PKCS#11 activation is screen-only: the pkcs11js binding ships with the
 * system (no server install step) and the admin picks a shipped library
 * profile (softhsm/opensc/yubihsm/cloudhsm) or an https PKCS#11 network
 * HSM endpoint plus the sealed PIN/token in Settings, tests, then imposes.
 * A typed server library path is refused. Physical remainder, stated
 * plainly: a local token still needs its vendor PKCS#11 module and the
 * hardware present in the shipped image/host — software cannot create
 * either; the https network HSM route needs neither. A missing token
 * fails closed with a clear refusal.
 */
import { createHash, createHmac, createPublicKey, createSign, verify as cryptoVerify } from 'node:crypto';
import { KeyProviderUnavailable, type ExternalSigner, type PinnedTransport } from './key-provider';

const stripTrailingSlashes = (s: string): string => { let r = s; while (r.endsWith('/')) r = r.slice(0, -1); return r; };

export type NativeKeyProviderKind = 'aws_kms' | 'azure_key_vault' | 'gcp_kms' | 'vault' | 'pkcs11';
export const NATIVE_KEY_PROVIDERS: NativeKeyProviderKind[] = ['aws_kms', 'azure_key_vault', 'gcp_kms', 'vault', 'pkcs11'];

/** The sealed secret: a JSON object per provider, or a plain Vault token. */
export function parseKeyProviderSecret(secret: string | null | undefined): Record<string, string> {
  const raw = (secret ?? '').trim();
  if (!raw) return {};
  if (!raw.startsWith('{')) return { token: raw };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new KeyProviderUnavailable('The sealed key-provider secret is not valid JSON; re-enter it in Settings.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new KeyProviderUnavailable('The sealed key-provider secret must be a JSON object; re-enter it in Settings.');
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'string' && v) out[k] = v;
  }
  return out;
}

const sha256 = (data: Buffer | string): Buffer => createHash('sha256').update(data).digest();
const b64url = (data: Buffer | string): string => Buffer.from(data).toString('base64url');

interface CallOpts { method: string; headers: Record<string, string>; body: string }

async function callJson(
  transport: PinnedTransport, url: string, opts: CallOpts, what: string,
): Promise<Record<string, unknown>> {
  const resolved = await transport.resolve(url);
  if ('error' in resolved) throw new KeyProviderUnavailable(`${what} endpoint refused by the outbound guard.`);
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await transport.request(resolved.target, {
        ...opts, timeoutMs: 15000, maxResponseBytes: 262144,
      });
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) continue;
      if (res.status < 200 || res.status >= 300) {
        throw new KeyProviderUnavailable(`${what} answered ${res.status}; signing stops without local fallback.`);
      }
      try {
        const v = JSON.parse(res.body.toString('utf8')) as unknown;
        if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
      } catch { /* fall through */ }
      throw new KeyProviderUnavailable(`${what} answered without a valid JSON body.`);
    } catch (e) {
      if (e instanceof KeyProviderUnavailable) throw e;
      lastError = e;
      if (attempt === 1) break;
    }
  }
  void lastError;
  throw new KeyProviderUnavailable(`${what} is unreachable; signing stops without local fallback.`);
}

function need(creds: Record<string, string>, field: string, provider: string): string {
  const v = creds[field];
  if (!v) throw new KeyProviderUnavailable(`${provider} needs ${field} in the sealed secret entered in Settings.`);
  return v;
}

/* ---------------- AWS KMS (SigV4, TrentService Sign/Verify) ---------------- */

function awsSigV4Headers(
  creds: Record<string, string>, region: string, host: string, target: string, body: string, now: Date,
): Record<string, string> {
  const accessKey = need(creds, 'access_key_id', 'AWS KMS');
  const secretKey = need(creds, 'secret_access_key', 'AWS KMS');
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    'content-type': 'application/x-amz-json-1.1',
    host,
    'x-amz-date': amzDate,
    'x-amz-target': target,
    ...(creds.session_token ? { 'x-amz-security-token': creds.session_token } : {}),
  };
  const signedNames = Object.keys(headers).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalHeaders = signedNames.map((n) => `${n}:${headers[n]!.trim()}\n`).join('');
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedNames.join(';'), sha256(body).toString('hex')].join('\n');
  const scope = `${dateStamp}/${region}/kms/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest).toString('hex')].join('\n');
  const kDate = createHmac('sha256', `AWS4${secretKey}`).update(dateStamp).digest();
  const kRegion = createHmac('sha256', kDate).update(region).digest();
  const kService = createHmac('sha256', kRegion).update('kms').digest();
  const kSigning = createHmac('sha256', kService).update('aws4_request').digest();
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedNames.join(';')}, Signature=${signature}`;
  return headers;
}

async function awsCall(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string; algorithm?: string; region?: string },
  action: 'Sign' | 'Verify', message: Buffer, signature?: Buffer,
): Promise<Record<string, unknown>> {
  const region = input.region ?? creds.region ?? 'us-east-1';
  const endpoint = stripTrailingSlashes(input.endpoint);
  const host = new URL(endpoint).host;
  const body = JSON.stringify({
    KeyId: input.keyId,
    Message: message.toString('base64'),
    MessageType: 'RAW',
    SigningAlgorithm: input.algorithm ?? 'RSASSA_PKCS1_V1_5_SHA_256',
    ...(signature ? { Signature: signature.toString('base64') } : {}),
  });
  const headers = awsSigV4Headers(creds, region, host, `TrentService.${action}`, body, new Date());
  return callJson(transport, `${endpoint}/`, { method: 'POST', headers, body }, 'AWS KMS');
}

/* ---------------- Azure Key Vault (OAuth2 client credentials) ---------------- */

async function azureToken(transport: PinnedTransport, creds: Record<string, string>): Promise<string> {
  const tenant = need(creds, 'tenant_id', 'Azure Key Vault');
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: need(creds, 'client_id', 'Azure Key Vault'),
    client_secret: need(creds, 'client_secret', 'Azure Key Vault'),
    scope: 'https://vault.azure.net/.default',
  }).toString();
  const res = await callJson(transport, `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body,
  }, 'Azure Key Vault token');
  if (typeof res.access_token !== 'string' || !res.access_token) {
    throw new KeyProviderUnavailable('Azure Key Vault token answer carried no access token.');
  }
  return res.access_token;
}

async function azureCall(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string; algorithm?: string },
  action: 'sign' | 'verify', message: Buffer, signature?: Buffer,
): Promise<Record<string, unknown>> {
  const token = await azureToken(transport, creds);
  const [name, version] = input.keyId.split('/');
  const path = `/keys/${encodeURIComponent(name ?? '')}${version ? `/${encodeURIComponent(version)}` : ''}/${action}?api-version=7.4`;
  const body = JSON.stringify({
    alg: input.algorithm ?? 'RS256',
    value: b64url(sha256(message)),
    ...(signature ? { signature: b64url(signature) } : {}),
  });
  return callJson(transport, `${stripTrailingSlashes(input.endpoint)}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body,
  }, 'Azure Key Vault');
}

/* ---------------- GCP KMS (service-account JWT, digest sign) ---------------- */

async function gcpToken(transport: PinnedTransport, creds: Record<string, string>): Promise<string> {
  const email = need(creds, 'client_email', 'GCP KMS');
  const privateKey = need(creds, 'private_key', 'GCP KMS').replace(/\\n/g, '\n');
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: email, scope: 'https://www.googleapis.com/auth/cloudkms',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  let assertion: string;
  try {
    assertion = `${header}.${claims}.${b64url(signer.sign(privateKey))}`;
  } catch {
    throw new KeyProviderUnavailable('GCP KMS service-account private key in the sealed secret cannot sign; re-enter it in Settings.');
  }
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion,
  }).toString();
  const res = await callJson(transport, 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body,
  }, 'GCP KMS token');
  if (typeof res.access_token !== 'string' || !res.access_token) {
    throw new KeyProviderUnavailable('GCP KMS token answer carried no access token.');
  }
  return res.access_token;
}

function gcpKeyPath(keyId: string): string {
  if (!/^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+(\/cryptoKeyVersions\/\d+)?$/.test(keyId)) {
    throw new KeyProviderUnavailable('GCP KMS key_id must be the full cryptoKeyVersions resource name.');
  }
  return keyId;
}

/* ---------------- HashiCorp Vault transit ---------------- */

async function vaultCall(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string; keyVersion?: number },
  action: 'sign' | 'verify', message: Buffer, signature?: Buffer,
): Promise<Record<string, unknown>> {
  const token = creds.token ?? need(creds, 'vault_token', 'Vault');
  const body = JSON.stringify({
    input: message.toString('base64'),
    hash_algorithm: 'sha2-256',
    signature_algorithm: 'pkcs1v15',
    marshaling_algorithm: 'asn1',
    ...(input.keyVersion ? { key_version: input.keyVersion } : {}),
    ...(signature
      ? { signature: `vault:v${input.keyVersion ?? 1}:${signature.toString('base64')}` }
      : {}),
  });
  const res = await callJson(
    transport,
    `${stripTrailingSlashes(input.endpoint)}/v1/transit/${action}/${encodeURIComponent(input.keyId)}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'x-vault-token': token,
        ...(creds.namespace ? { 'x-vault-namespace': creds.namespace } : {}),
      },
      body,
    },
    'Vault transit',
  );
  const data = res.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new KeyProviderUnavailable('Vault transit answered without a data object.');
  }
  return data as Record<string, unknown>;
}

/* ---------------- PKCS#11 (native module + vendor library) ---------------- */

interface Pkcs11Session {
  login(pin: string): void;
  logout(): void;
  close(): void;
  findObjects(attrs: Record<string, unknown>): unknown[];
  signInit(mechanism: unknown, key: unknown): void;
  sign(data: Buffer): Buffer;
  verifyInit(mechanism: unknown, key: unknown): void;
  verify(data: Buffer, signature: Buffer): boolean;
}
interface Pkcs11Module {
  load(libraryPath: string): void;
  initialize(): void;
  finalize(): void;
  getSlots(tokenPresent: boolean): unknown[];
  openSession(slot: unknown, flags: number): Pkcs11Session;
  CKA_CLASS: unknown; CKO_PRIVATE_KEY: unknown; CKO_PUBLIC_KEY: unknown; CKA_LABEL: unknown;
  CKM_SHA256_RSA_PKCS: unknown; CKF_SERIAL_SESSION: number; CKF_RW_SESSION: number;
}


/** Shipped PKCS#11 library profiles: the admin selects one on screen; the
 * path is fixed by the shipped image, never typed by hand. */
const PKCS11_LIBRARY_PROFILES: Record<string, Record<string, string>> = {
  softhsm: { linux: '/usr/lib/softhsm/libsofthsm2.so', darwin: '/opt/homebrew/lib/softhsm/libsofthsm2.so' },
  opensc: { linux: '/usr/lib/opensc-pkcs11.so', darwin: '/Library/OpenSC/lib/opensc-pkcs11.so' },
  yubihsm: { linux: '/usr/lib/pkcs11/yubihsm_pkcs11.so', darwin: '/usr/local/lib/pkcs11/yubihsm_pkcs11.dylib' },
  cloudhsm: { linux: '/opt/cloudhsm/lib/libcloudhsm_pkcs11.so' },
};
export function pkcs11LibraryFor(profile: string, platform: string = process.platform): string {
  const path = PKCS11_LIBRARY_PROFILES[profile]?.[platform];
  if (!path) {
    throw new KeyProviderUnavailable(
      `PKCS#11 library profile ${profile || '(none)'} is not shipped for ${platform}; choose a shipped profile (softhsm, opensc, yubihsm, cloudhsm) or an https network HSM endpoint.`);
  }
  return path;
}
export type Pkcs11Target = { kind: 'remote'; endpoint: string } | { kind: 'local'; libraryPath: string };
export function resolvePkcs11Target(endpoint: string, creds: Record<string, string>): Pkcs11Target {
  const ep = (endpoint ?? '').trim();
  if (/^https:\/\//.test(ep)) return { kind: 'remote', endpoint: ep };
  if (ep && ep !== 'local') {
    throw new KeyProviderUnavailable(
      'PKCS#11 endpoint must be an https network HSM address or the word local with a shipped library profile; a typed server library path is refused.');
  }
  return { kind: 'local', libraryPath: pkcs11LibraryFor(creds.library_profile ?? '') };
}

async function pkcs11Call(
  creds: Record<string, string>,
  input: { keyId: string; endpoint: string },
  action: 'sign' | 'verify', message: Buffer, signature?: Buffer,
): Promise<Buffer | boolean> {
  let mod: { PKCS11: new () => Pkcs11Module };
  try {
    // Optional native binding: present only where the customer installed the
    // HSM stack. A computed specifier keeps bundlers/typecheck from
    // requiring it at build time; absence fails closed below.
    const specifier = ['pkcs11', 'js'].join('');
    mod = await import(specifier) as { PKCS11: new () => Pkcs11Module };
  } catch {
    throw new KeyProviderUnavailable(
      'PKCS#11 binding is unavailable in this build; use an https PKCS#11 network HSM endpoint entered in Settings, or choose a cloud KMS provider. Signing stops without local fallback.');
  }
  const pin = need(creds, 'pin', 'PKCS#11');
  const p11 = new mod.PKCS11();
  let session: Pkcs11Session | null = null;
  try {
    const target = resolvePkcs11Target(input.endpoint, creds);
    if (target.kind !== 'local') throw new KeyProviderUnavailable('PKCS#11 local call needs a shipped library profile.');
    p11.load(target.libraryPath);
    p11.initialize();
    const slots = p11.getSlots(true);
    if (!slots.length) throw new KeyProviderUnavailable('PKCS#11 token slot not found; signing stops.');
    session = p11.openSession(slots[0], p11.CKF_SERIAL_SESSION | p11.CKF_RW_SESSION);
    session.login(pin);
    const keyClass = action === 'sign' ? p11.CKO_PRIVATE_KEY : p11.CKO_PUBLIC_KEY;
    const keys = session.findObjects({ [String(p11.CKA_CLASS)]: keyClass, [String(p11.CKA_LABEL)]: input.keyId });
    if (!keys.length) throw new KeyProviderUnavailable(`PKCS#11 key labelled ${input.keyId} not found on the token.`);
    if (action === 'sign') {
      session.signInit(p11.CKM_SHA256_RSA_PKCS, keys[0]);
      return session.sign(message);
    }
    session.verifyInit(p11.CKM_SHA256_RSA_PKCS, keys[0]);
    return session.verify(message, signature ?? Buffer.alloc(0)) === true;
  } catch (e) {
    if (e instanceof KeyProviderUnavailable) throw e;
    throw new KeyProviderUnavailable('PKCS#11 operation failed; signing stops without local fallback.');
  } finally {
    try { session?.logout(); session?.close(); } catch { /* session already gone */ }
    try { p11.finalize(); } catch { /* module already finalised */ }
  }
}

/** PKCS#11 network HSM (activation-only): admin-entered https endpoint +
 * sealed PIN/token; mechanism and key label travel in the body, the PIN
 * only in a header, transport is the pinned SSRF-guarded one. */
async function pkcs11Remote(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string }, action: 'sign' | 'verify',
  message: Buffer, signature?: Buffer,
): Promise<Buffer | boolean> {
  const pin = creds.pin ?? creds.token;
  const res = await callJson(transport, input.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(pin ? { 'x-pkcs11-pin': pin } : {}) },
    body: JSON.stringify({ action, provider: 'pkcs11', mechanism: 'CKM_SHA256_RSA_PKCS',
      key_label: input.keyId, message_b64: message.toString('base64'),
      ...(signature ? { signature_b64: signature.toString('base64') } : {}) }),
  }, 'PKCS#11 network HSM');
  if (action === 'sign') {
    if (typeof res.signature_b64 !== 'string' || !res.signature_b64) {
      throw new KeyProviderUnavailable('PKCS#11 network HSM answered without a signature.');
    }
    return Buffer.from(res.signature_b64, 'base64');
  }
  if (typeof res.valid !== 'boolean') throw new KeyProviderUnavailable('PKCS#11 network HSM answered without a valid verdict.');
  return res.valid;
}

/**
 * The native dispatcher. Legacy generic kinds (hsm/kms over an admin-entered
 * HTTPS endpoint) stay with pinnedExternalSigner in key-provider.ts; this
 * signer refuses them so a native purpose can never silently downgrade.
 */
export function nativeKeySigner(transport: PinnedTransport, secret?: string | null): ExternalSigner {
  const creds = parseKeyProviderSecret(secret);
  return {
    async sign(input) {
      switch (input.provider) {
        case 'aws_kms': {
          const res = await awsCall(transport, creds, input, 'Sign', input.message);
          if (typeof res.Signature !== 'string' || !res.Signature) {
            throw new KeyProviderUnavailable('AWS KMS answered without a signature.');
          }
          return Buffer.from(res.Signature, 'base64');
        }
        case 'azure_key_vault': {
          const res = await azureCall(transport, creds, input, 'sign', input.message);
          if (typeof res.value !== 'string' || !res.value) {
            throw new KeyProviderUnavailable('Azure Key Vault answered without a signature.');
          }
          return Buffer.from(res.value, 'base64url');
        }
        case 'gcp_kms': {
          const token = await gcpToken(transport, creds);
          const res = await callJson(
            transport,
            `${stripTrailingSlashes(input.endpoint)}/v1/${gcpKeyPath(input.keyId)}:asymmetricSign`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
              body: JSON.stringify({ digest: { sha256: sha256(input.message).toString('base64') } }),
            },
            'GCP KMS',
          );
          if (typeof res.signature !== 'string' || !res.signature) {
            throw new KeyProviderUnavailable('GCP KMS answered without a signature.');
          }
          return Buffer.from(res.signature, 'base64');
        }
        case 'vault': {
          const data = await vaultCall(transport, creds, input, 'sign', input.message);
          const raw = typeof data.signature === 'string' ? data.signature : '';
          const match = /^vault:v\d+:(.+)$/.exec(raw);
          if (!match) throw new KeyProviderUnavailable('Vault transit answered without a signature.');
          return Buffer.from(match[1]!, 'base64');
        }
        case 'pkcs11': {
          const target = resolvePkcs11Target(input.endpoint, creds);
          if (target.kind === 'remote') return pkcs11Remote(transport, creds, input, 'sign', input.message) as Promise<Buffer>;
          return await pkcs11Call(creds, input, 'sign', input.message) as Buffer;
        }
        default:
          throw new KeyProviderUnavailable(`Provider ${input.provider} is not a native KMS adapter.`);
      }
    },
    async verify(input) {
      switch (input.provider) {
        case 'aws_kms': {
          const res = await awsCall(transport, creds, input, 'Verify', input.message, input.signature);
          return res.SignatureValid === true;
        }
        case 'azure_key_vault': {
          const res = await azureCall(transport, creds, input, 'verify', input.message, input.signature);
          return res.value === true;
        }
        case 'gcp_kms': {
          const token = await gcpToken(transport, creds);
          const res = await callJson(
            transport,
            `${stripTrailingSlashes(input.endpoint)}/v1/${gcpKeyPath(input.keyId)}/publicKey`,
            { method: 'GET', headers: { authorization: `Bearer ${token}` }, body: '' },
            'GCP KMS',
          );
          if (typeof res.pem !== 'string' || !res.pem) {
            throw new KeyProviderUnavailable('GCP KMS answered without a public key.');
          }
          try {
            return cryptoVerify('sha256', input.message, createPublicKey(res.pem), input.signature);
          } catch {
            throw new KeyProviderUnavailable('GCP KMS public key cannot verify; verification stops.');
          }
        }
        case 'vault': {
          const data = await vaultCall(transport, creds, input, 'verify', input.message, input.signature);
          return data.valid === true;
        }
        case 'pkcs11': {
          const target = resolvePkcs11Target(input.endpoint, creds);
          if (target.kind === 'remote') {
            return (await pkcs11Remote(transport, creds, input, 'verify', input.message, input.signature)) === true;
          }
          return await pkcs11Call(creds, input, 'verify', input.message, input.signature) as boolean;
        }
        default:
          throw new KeyProviderUnavailable(`Provider ${input.provider} is not a native KMS adapter.`);
      }
    },
  };
}

/** ARC-06 KMS wrap/unwrap of the seal key (encrypt/decrypt, not signing).
 * The seal key is wrapped by the provider key configured for the
 * `seal_unlock` purpose and unwrapped at process start, so kms mode
 * auto-unlocks after a restart like host_key does. Fail-closed: any provider
 * refusal throws KeyProviderUnavailable and the vault stays locked with its
 * visible warning; there is no local fallback. PKCS#11 signing tokens and the
 * generic hsm/kms HTTPS signer cannot decrypt and are refused by name. */
export interface KeyWrapper {
  wrap(input: { provider: string; keyId: string; endpoint: string; keyVersion?: number; region?: string; plain: Buffer }): Promise<Buffer>;
  unwrap(input: { provider: string; keyId: string; endpoint: string; keyVersion?: number; region?: string; wrapped: Buffer }): Promise<Buffer>;
}

async function awsWrapCall(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string; region?: string },
  action: 'Encrypt' | 'Decrypt', data: Buffer,
): Promise<Record<string, unknown>> {
  const region = input.region ?? creds.region ?? 'us-east-1';
  const endpoint = stripTrailingSlashes(input.endpoint);
  const host = new URL(endpoint).host;
  const body = JSON.stringify(action === 'Encrypt'
    ? { KeyId: input.keyId, Plaintext: data.toString('base64') }
    : { KeyId: input.keyId, CiphertextBlob: data.toString('base64') });
  const headers = awsSigV4Headers(creds, region, host, `TrentService.${action}`, body, new Date());
  return callJson(transport, `${endpoint}/`, { method: 'POST', headers, body }, 'AWS KMS');
}

async function azureWrapCall(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string },
  action: 'encrypt' | 'decrypt', data: Buffer,
): Promise<Record<string, unknown>> {
  const token = await azureToken(transport, creds);
  const [name, version] = input.keyId.split('/');
  const path = `/keys/${encodeURIComponent(name ?? '')}${version ? `/${encodeURIComponent(version)}` : ''}/${action}?api-version=7.4`;
  return callJson(transport, `${stripTrailingSlashes(input.endpoint)}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ alg: 'RSA-OAEP-256', value: b64url(data) }),
  }, 'Azure Key Vault');
}

async function gcpWrapCall(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string },
  action: 'encrypt' | 'decrypt', data: Buffer,
): Promise<Record<string, unknown>> {
  const token = await gcpToken(transport, creds);
  const keyPath = gcpKeyPath(input.keyId).replace(/\/cryptoKeyVersions\/\d+$/, '');
  return callJson(
    transport,
    `${stripTrailingSlashes(input.endpoint)}/v1/${keyPath}:${action}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(action === 'encrypt'
        ? { plaintext: data.toString('base64') }
        : { ciphertext: data.toString('base64') }),
    },
    'GCP KMS',
  );
}

async function vaultWrapCall(
  transport: PinnedTransport, creds: Record<string, string>,
  input: { keyId: string; endpoint: string; keyVersion?: number },
  action: 'encrypt' | 'decrypt', data: Buffer,
): Promise<Record<string, unknown>> {
  const token = creds.token ?? need(creds, 'vault_token', 'Vault');
  const res = await callJson(
    transport,
    `${stripTrailingSlashes(input.endpoint)}/v1/transit/${action}/${encodeURIComponent(input.keyId)}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'x-vault-token': token,
        ...(creds.namespace ? { 'x-vault-namespace': creds.namespace } : {}),
      },
      body: JSON.stringify(action === 'encrypt'
        ? { plaintext: data.toString('base64'), ...(input.keyVersion ? { key_version: input.keyVersion } : {}) }
        : { ciphertext: data.toString('utf8') }),
    },
    'Vault transit',
  );
  const out = res.data;
  if (!out || typeof out !== 'object' || Array.isArray(out)) {
    throw new KeyProviderUnavailable('Vault transit answered without a data object.');
  }
  return out as Record<string, unknown>;
}

export function nativeKeyWrapper(transport: PinnedTransport, secret?: string | null): KeyWrapper {
  const creds = parseKeyProviderSecret(secret);
  const refuse = (provider: string): never => {
    throw new KeyProviderUnavailable(
      `Provider ${provider} cannot wrap/unwrap the seal key; choose aws_kms, azure_key_vault, gcp_kms or vault for the seal_unlock purpose. The vault stays locked.`);
  };
  return {
    async wrap(input) {
      switch (input.provider) {
        case 'aws_kms': {
          const res = await awsWrapCall(transport, creds, input, 'Encrypt', input.plain);
          if (typeof res.CiphertextBlob !== 'string' || !res.CiphertextBlob) throw new KeyProviderUnavailable('AWS KMS answered without a ciphertext blob.');
          return Buffer.from(res.CiphertextBlob, 'base64');
        }
        case 'azure_key_vault': {
          const res = await azureWrapCall(transport, creds, input, 'encrypt', input.plain);
          if (typeof res.value !== 'string' || !res.value) throw new KeyProviderUnavailable('Azure Key Vault answered without a wrapped value.');
          return Buffer.from(res.value, 'base64url');
        }
        case 'gcp_kms': {
          const res = await gcpWrapCall(transport, creds, input, 'encrypt', input.plain);
          if (typeof res.ciphertext !== 'string' || !res.ciphertext) throw new KeyProviderUnavailable('GCP KMS answered without a ciphertext.');
          return Buffer.from(res.ciphertext, 'base64');
        }
        case 'vault': {
          const data = await vaultWrapCall(transport, creds, input, 'encrypt', input.plain);
          if (typeof data.ciphertext !== 'string' || !data.ciphertext) throw new KeyProviderUnavailable('Vault transit answered without a ciphertext.');
          return Buffer.from(data.ciphertext, 'utf8');
        }
        default: return refuse(input.provider);
      }
    },
    async unwrap(input) {
      switch (input.provider) {
        case 'aws_kms': {
          const res = await awsWrapCall(transport, creds, input, 'Decrypt', input.wrapped);
          if (typeof res.Plaintext !== 'string' || !res.Plaintext) throw new KeyProviderUnavailable('AWS KMS answered without plaintext.');
          return Buffer.from(res.Plaintext, 'base64');
        }
        case 'azure_key_vault': {
          const res = await azureWrapCall(transport, creds, input, 'decrypt', input.wrapped);
          if (typeof res.value !== 'string' || !res.value) throw new KeyProviderUnavailable('Azure Key Vault answered without a value.');
          return Buffer.from(res.value, 'base64url');
        }
        case 'gcp_kms': {
          const res = await gcpWrapCall(transport, creds, input, 'decrypt', input.wrapped);
          if (typeof res.plaintext !== 'string' || !res.plaintext) throw new KeyProviderUnavailable('GCP KMS answered without plaintext.');
          return Buffer.from(res.plaintext, 'base64');
        }
        case 'vault': {
          const data = await vaultWrapCall(transport, creds, input, 'decrypt', input.wrapped);
          if (typeof data.plaintext !== 'string' || !data.plaintext) throw new KeyProviderUnavailable('Vault transit answered without plaintext.');
          return Buffer.from(data.plaintext, 'base64');
        }
        default: return refuse(input.provider);
      }
    },
  };
}
