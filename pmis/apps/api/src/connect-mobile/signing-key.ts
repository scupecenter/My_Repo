import { execFile, spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, X509Certificate } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEncKey } from '../common/totp';

// Android release signing key (Connect Mobile, 9732): the admin enters the signing key ONCE from
// Settings > Connect > Mobile — generated here, or an existing PKCS#12 keystore imported — and it persists
// (sealed, connect_mobile_signing_secret) so the same key signs every build and every update, for
// distribution through the system's own App Marketplace. Changing it is an explicit admin action with a
// warning, because a different signing key breaks updates for installed apps. The keystore and its password
// are never stored or logged in plain form: they persist only inside the sealed envelope below, and the
// public alias, certificate SHA-256 fingerprint and serial are recorded alongside. openssl is the one
// external tool; when it is absent the error says so plainly. Passwords reach openssl only on stdin, never
// in argv (visible in the process list), the environment or a file, and key material on disk lives only in
// a private temp directory (0700) wiped in `finally`.

export interface AndroidKeystoreOptions {
  /** Keystore entry alias (the friendly name inside the PKCS#12 bundle). */
  alias: string;
  /** Keystore password, chosen by the admin. Persisted only inside the sealed envelope, never in plain form. */
  password: string;
  keySizeBits: 2048 | 3072 | 4096;
  validityYears: number;
  /** Certificate common name (the app / organisation name shown in the self-signed certificate). */
  commonName: string;
}

export interface GeneratedAndroidKeystore {
  /** The PKCS#12 (.p12) keystore bytes, ready to download and to seal for persistence. */
  buffer: Buffer;
  /** SHA-256 fingerprint of the signing certificate, colon-separated upper-case hex. */
  fingerprint: string;
  /** Certificate serial number, upper-case hex (X509Certificate.serialNumber). */
  serialNumber: string;
  alias: string;
}

/** What inspectKeystore reads out of an imported PKCS#12 keystore: public certificate facts only. */
export interface InspectedKeystore {
  fingerprint: string;
  serialNumber: string;
  /** The friendlyName inside the bundle, when openssl reports one and it fits the alias form. */
  alias: string | null;
  /** Certificate expiry (X509Certificate.validTo, ISO). */
  validTo: string;
}

/** The alias form the settings contract and the record door accept: letters, digits, dot, dash, underscore. */
const SIGNING_KEY_ALIAS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Fixed absolute locations only: openssl is never resolved through PATH (a writable PATH entry must not choose the binary that handles signing keys). OPENSSL_BIN may override with an absolute path. */
function opensslBin(): string {
  const override = process.env.OPENSSL_BIN?.trim();
  if (override && override.startsWith('/')) return override;
  for (const candidate of ['/usr/bin/openssl', '/usr/local/bin/openssl', '/opt/homebrew/bin/openssl']) {
    try { accessSync(candidate, constants.X_OK); return candidate; } catch { /* try the next fixed location */ }
  }
  return '/usr/bin/openssl';
}

function runOpenssl(args: string[], stdin?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(opensslBin(), args, { shell: false, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          reject(new Error('openssl is not installed on the server, so the Android signing key cannot be generated here.'));
          return;
        }
        // openssl's own stderr is not surfaced: it can echo file paths, and the caller only needs the failure.
        reject(new Error('openssl failed on the Android signing key.'));
        return;
      }
      resolve(stdout);
    });
    if (stdin !== undefined) child.stdin?.end(stdin);
    else child.stdin?.end();
  });
}

/** runOpenssl with one extra pipe on fd 3, for input that must never touch disk or argv. */
function runOpensslFd(args: string[], stdin: string, fd3: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(opensslBin(), args,
      { shell: false, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.stdout?.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) { child.kill('SIGKILL'); return; }
      chunks.push(chunk);
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(err.code === 'ENOENT'
        ? new Error('openssl is not installed on the server, so the Android signing key cannot be generated here.')
        : new Error('openssl failed on the Android signing key.'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || size > 4 * 1024 * 1024) {
        reject(new Error('openssl failed on the Android signing key.'));
        return;
      }
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    child.stderr?.resume();
    child.stdin?.end(stdin);
    (child.stdio[3] as Writable | null)?.end(fd3);
  });
}

/** Escape a value for an openssl -subj distinguished name (RFC 2253 specials plus the '/' separator). */
function subjValue(value: string): string {
  return value.replace(/([\\/,=+<>#;"\n\r])/g, '\\$1');
}

export async function generateAndroidKeystore(opts: AndroidKeystoreOptions): Promise<GeneratedAndroidKeystore> {
  const alias = opts.alias.trim();
  if (!SIGNING_KEY_ALIAS.test(alias)) {
    throw new Error('The keystore alias is letters, digits, dot, dash and underscore, up to 100 characters.');
  }
  if (opts.password.length < 12 || opts.password.length > 200) {
    throw new Error('The keystore password is 12 to 200 characters.');
  }
  if (![2048, 3072, 4096].includes(opts.keySizeBits)) {
    throw new Error('The key size is 2048, 3072 or 4096 bits.');
  }
  if (!Number.isInteger(opts.validityYears) || opts.validityYears < 1 || opts.validityYears > 50) {
    throw new Error('The certificate validity is 1 to 50 years.');
  }
  const commonName = opts.commonName.trim().slice(0, 64) || 'Connect Mobile';

  const dir = await mkdtemp(join(tmpdir(), 'connect-mobile-signing-'));
  await chmod(dir, 0o700);
  try {
    const keyPath = join(dir, 'key.pem');
    const certPath = join(dir, 'cert.pem');
    const p12Path = join(dir, 'release.p12');
    // RSA key + self-signed certificate (code-signing usage, not a CA), SHA-256 signature.
    await runOpenssl([
      'req', '-x509', '-newkey', `rsa:${opts.keySizeBits}`, '-nodes', '-sha256',
      '-keyout', keyPath, '-out', certPath,
      '-days', String(opts.validityYears * 365),
      '-subj', `/CN=${subjValue(commonName)}`,
      '-addext', 'basicConstraints=critical,CA:false',
      '-addext', 'keyUsage=critical,digitalSignature',
    ]);
    const certPem = await readFile(certPath, 'utf8');
    const cert = new X509Certificate(certPem);
    const fingerprint = cert.fingerprint256;
    const serialNumber = cert.serialNumber;
    // PKCS#12 bundle under the alias; the password goes in on stdin only (-passout stdin).
    await runOpenssl([
      'pkcs12', '-export', '-inkey', keyPath, '-in', certPath,
      '-name', alias, '-out', p12Path, '-passout', 'stdin',
    ], opts.password);
    const buffer = await readFile(p12Path);
    if (buffer.length === 0) throw new Error('openssl produced an empty keystore.');
    return { buffer, fingerprint, serialNumber, alias };
  } finally {
    // Wipe the private key material whatever happened above.
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Inspect an existing PKCS#12 keystore the admin imports: openssl parses it with the password on stdin
 * (-passin stdin, -nokeys -clcerts, so no private key is ever printed) and the certificate PEM is read for
 * its fingerprint and serial; the bundle friendlyName is the alias when present. A wrong password or a
 * file that is not a PKCS#12 keystore is refused with one plain message.
 */
export async function inspectKeystore(buffer: Buffer, password: string): Promise<InspectedKeystore> {
  // One DER SEQUENCE whose declared length is exactly the buffer: nothing trailing, nothing cut.
  const derLength = ((): number => {
    if (buffer.length < 2 || buffer.length > 1_000_000 || buffer[0] !== 0x30) return -1;
    const first = buffer[1] as number;
    if (first < 0x80) return 2 + first;
    const octets = first & 0x7f;
    if (octets < 1 || octets > 4 || buffer.length < 2 + octets) return -1;
    let length = 0;
    for (let i = 0; i < octets; i += 1) length = length * 256 + (buffer[2 + i] as number);
    return 2 + octets + length;
  })();
  if (derLength !== buffer.length) {
    throw new Error('The imported file is not a PKCS#12 (.p12) keystore.');
  }
  if (password.length < 1 || password.length > 200) {
    throw new Error('The keystore password is 1 to 200 characters.');
  }
  // The bundle reaches openssl through a private temp file (0600 in a 0700 directory, wiped
  // below) and the password on stdin: imported key material is never in argv or the environment.
  let out: string;
  const dir = await mkdtemp(join(tmpdir(), 'connect-mobile-inspect-'));
  await chmod(dir, 0o700);
  try {
    const p12Path = join(dir, 'import.p12');
    await writeFile(p12Path, buffer, { mode: 0o600 });
    out = await runOpenssl(['pkcs12', '-in', p12Path, '-passin', 'stdin', '-nokeys', '-clcerts'], password);
  } catch (e) {
    if (e instanceof Error && e.message.includes('openssl is not installed')) throw e;
    throw new Error('The keystore could not be opened: the password is wrong or the file is not a PKCS#12 (.p12) keystore.', { cause: e });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  const pem = out.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)?.[0];
  if (!pem) throw new Error('The keystore holds no signing certificate.');
  const cert = new X509Certificate(pem);
  const friendly = out.split('\n').map((l) => l.trim()).find((l) => l.startsWith('friendlyName:'))?.slice('friendlyName:'.length).trim() || null;
  return {
    fingerprint: cert.fingerprint256,
    serialNumber: cert.serialNumber,
    alias: friendly !== null && SIGNING_KEY_ALIAS.test(friendly) ? friendly : null,
    validTo: new Date(cert.validTo).toISOString(),
  };
}

// Sealed persistence of the one signing key: AES-256-GCM under a key derived from TOTP_ENC_KEY (HKDF, own
// label, the push-crypto envelope format `v1:<base64url(iv | tag | ciphertext)>`). The envelope holds the
// keystore bytes, its password and the alias together, so the key entered once can be re-exported for the
// build secrets exactly as entered; the AAD binds it to this one purpose. Only the sealed text reaches the
// database (mobile_signing_key_store); unsealing happens only for the admin export.
const SIGNING_HKDF_LABEL = 'connect-mobile-signing-key-v1';
const SIGNING_AAD = 'connect-mobile:signing-keystore';

function signingSealingKey(totpEncKey: string): Buffer {
  const master = parseEncKey(totpEncKey);
  if (!master) throw new Error('signing key sealing is not configured');
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), SIGNING_HKDF_LABEL, 32));
}

export interface SigningKeystoreEnvelope {
  buffer: Buffer;
  password: string;
  alias: string;
}

export function sealSigningKeystore(totpEncKey: string, env: SigningKeystoreEnvelope): string {
  const plain = JSON.stringify({
    keystoreBase64: env.buffer.toString('base64'),
    password: env.password,
    alias: env.alias,
  });
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', signingSealingKey(totpEncKey), iv);
  c.setAAD(Buffer.from(SIGNING_AAD));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url')}`;
}

export function openSigningKeystore(totpEncKey: string, sealed: string): SigningKeystoreEnvelope {
  if (!sealed.startsWith('v1:')) throw new Error('unknown sealed signing key envelope');
  const raw = Buffer.from(sealed.slice(3), 'base64url');
  if (raw.length < 12 + 16 + 1) throw new Error('short sealed signing key envelope');
  const d = createDecipheriv('aes-256-gcm', signingSealingKey(totpEncKey), raw.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(SIGNING_AAD));
  d.setAuthTag(raw.subarray(12, 28));
  const plain = Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  const v = JSON.parse(plain) as { keystoreBase64?: unknown; password?: unknown; alias?: unknown };
  if (typeof v.keystoreBase64 !== 'string' || typeof v.password !== 'string' || typeof v.alias !== 'string') {
    throw new Error('sealed signing key envelope is incomplete');
  }
  return { buffer: Buffer.from(v.keystoreBase64, 'base64'), password: v.password, alias: v.alias };
}
