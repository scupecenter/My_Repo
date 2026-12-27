// Connect E2E encryption, web client (migration 9631; design docs/spec/connect-e2e-trust-model.md as adopted in PR #3806).
//
// The adopted primitives, exactly: Ed25519 identity key per person, X25519 + Ed25519 device keys with an
// identity-signed certificate, versioned AES-256-GCM channel keys with per-device envelopes, rotation on member
// removal / device revocation. The server never sees a private key: it stores public keys, certificates and envelopes
// only, and this module never sends a private key anywhere. Private keys live in IndexedDB on this device; the
// identity key is exportable only so the recovery backup can be made (it leaves the device encrypted with the
// recovery code, never in the clear).
//
// Envelope (v1): an ephemeral X25519 keypair, ECDH with the device X25519 public key, HKDF-SHA-256
// (info 'connect-e2e-envelope-v1') to an AES-256-GCM wrap key, which wraps the 32-byte channel key. A message is
// AES-256-GCM under the channel key of its version, AAD '<thread id>:<version>', wire form base64url(nonce ||
// ciphertext). A new member receives the current version only: history before their join stays unreadable.
//
// Browsers without Ed25519/X25519 in WebCrypto cannot do E2E: supportsE2e() feature-detects, and the UI refuses to
// enable it there instead of silently falling back to something weaker.

const ENVELOPE_INFO = 'connect-e2e-envelope-v1';
const DB_NAME = 'connect-e2e-keys';
const STORE = 'keys';

interface DeviceKeyMaterial {
  devicePublicKey: string; // base64url SPKI
  deviceSigningPublicKey: string; // base64url SPKI
  certificate: string; // base64url Ed25519 signature over (device X25519 SPKI || device Ed25519 SPKI)
}
interface Envelope { epk: string; nonce: string; wrapped: string }

type Subtle = SubtleCrypto;
const subtle = (): Subtle => globalThis.crypto.subtle;

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
export function unb64url(s: string): Uint8Array {
  const norm = s.replaceAll('-', '+').replaceAll('_', '/');
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const utf8 = (s: string) => new TextEncoder().encode(s);
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** True when this browser can do the adopted profile. Older browsers report false and the UI refuses E2E there. */
export async function supportsE2e(s: Subtle = subtle()): Promise<boolean> {
  try {
    const id = await s.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
    const dh = await s.generateKey({ name: 'X25519' }, false, ['deriveBits']);
    const aes = await s.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return !!(id.publicKey && dh.publicKey && aes);
  } catch {
    return false;
  }
}

/** The identity keypair of this person. The private key stays in IndexedDB; only the public key leaves the device. */
export async function generateIdentityKey(s: Subtle = subtle()): Promise<{ publicKey: string; privateKey: CryptoKey }> {
  const pair = await s.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  return { publicKey: b64url(await s.exportKey('spki', pair.publicKey)), privateKey: pair.privateKey };
}

/** A device keypair plus its certificate: the identity key signs (device X25519 SPKI || device Ed25519 SPKI). */
export async function generateDeviceKeys(identityPrivate: CryptoKey, s: Subtle = subtle()): Promise<DeviceKeyMaterial & { devicePrivateKey: CryptoKey }> {
  const dh = await s.generateKey({ name: 'X25519' }, false, ['deriveBits']);
  const sig = await s.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
  const dhSpki = new Uint8Array(await s.exportKey('spki', dh.publicKey));
  const sigSpki = new Uint8Array(await s.exportKey('spki', sig.publicKey));
  const cert = await s.sign({ name: 'Ed25519' }, identityPrivate, concat(dhSpki, sigSpki) as BufferSource);
  return {
    devicePublicKey: b64url(dhSpki),
    deviceSigningPublicKey: b64url(sigSpki),
    certificate: b64url(cert),
    devicePrivateKey: dh.privateKey,
  };
}

/** The chain device -> identity: the certificate must be the identity signature over the two device public keys. */
export async function verifyDeviceCertificate(
  identityPublicKey: string, deviceSigningPublicKey: string, devicePublicKey: string, certificate: string, s: Subtle = subtle(),
): Promise<boolean> {
  try {
    const idPub = await s.importKey('spki', unb64url(identityPublicKey) as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    return await s.verify(
      { name: 'Ed25519' }, idPub, unb64url(certificate) as BufferSource,
      concat(unb64url(devicePublicKey), unb64url(deviceSigningPublicKey)) as BufferSource,
    );
  } catch {
    return false;
  }
}

/** A fresh channel key: 32 random bytes (kept in memory only until wrapped for distribution). */
export function generateChannelKeyBytes(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(32));
}

async function importChannelKey(raw: Uint8Array, s: Subtle): Promise<CryptoKey> {
  return s.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Wrap a channel key for one device: an ephemeral X25519 keypair, ECDH, HKDF, AES-GCM. */
export async function wrapChannelKey(channelKeyRaw: Uint8Array, devicePublicKey: string, s: Subtle = subtle()): Promise<Envelope> {
  const eph = await s.generateKey({ name: 'X25519' }, false, ['deriveBits']);
  const devicePub = await s.importKey('spki', unb64url(devicePublicKey) as BufferSource, { name: 'X25519' }, false, []);
  const shared = await s.deriveBits({ name: 'X25519', public: devicePub }, eph.privateKey, 256);
  const hkdfKey = await s.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  const wrapKey = await s.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(ENVELOPE_INFO) },
    hkdfKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await s.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, wrapKey, channelKeyRaw as BufferSource);
  return { epk: b64url(await s.exportKey('spki', eph.publicKey)), nonce: b64url(nonce), wrapped: b64url(wrapped) };
}

/** Open my envelope of a channel key with this device's X25519 private key. */
export async function unwrapChannelKey(envelope: Envelope, devicePrivateKey: CryptoKey, s: Subtle = subtle()): Promise<Uint8Array> {
  const ephPub = await s.importKey('spki', unb64url(envelope.epk) as BufferSource, { name: 'X25519' }, false, []);
  const shared = await s.deriveBits({ name: 'X25519', public: ephPub }, devicePrivateKey, 256);
  const hkdfKey = await s.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  const wrapKey = await s.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(ENVELOPE_INFO) },
    hkdfKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  const raw = await s.decrypt({ name: 'AES-GCM', iv: unb64url(envelope.nonce) as BufferSource }, wrapKey, unb64url(envelope.wrapped) as BufferSource);
  return new Uint8Array(raw);
}

/** Encrypt a message body under a channel key version. Wire form: base64url(nonce || ciphertext). */
export async function encryptMessage(channelKeyRaw: Uint8Array, threadId: string, version: number, plaintext: string, s: Subtle = subtle()): Promise<string> {
  const key = await importChannelKey(channelKeyRaw, s);
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await s.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource, additionalData: utf8(`${threadId}:${version}`) }, key, utf8(plaintext));
  return b64url(concat(nonce, new Uint8Array(ct)));
}

/** Decrypt a message body. Throws when the key, the thread, the version or the bytes do not match. */
export async function decryptMessage(channelKeyRaw: Uint8Array, threadId: string, version: number, wire: string, s: Subtle = subtle()): Promise<string> {
  const key = await importChannelKey(channelKeyRaw, s);
  const bytes = unb64url(wire);
  const nonce = bytes.slice(0, 12);
  const ct = bytes.slice(12);
  const pt = await s.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource, additionalData: utf8(`${threadId}:${version}`) }, key, ct as BufferSource);
  return new TextDecoder().decode(pt);
}

/** The 256-bit recovery code, shown once at identity creation and never stored server-side. */
export function generateRecoveryCode(): string {
  return b64url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

/** The encrypted identity backup: salt || nonce || AES-GCM(pkcs8 of the identity key), the key from the recovery code. */
export async function createRecoveryBackup(identityPrivate: CryptoKey, recoveryCode: string, s: Subtle = subtle()): Promise<string> {
  const pkcs8 = new Uint8Array(await s.exportKey('pkcs8', identityPrivate));
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const base = await s.importKey('raw', unb64url(recoveryCode) as BufferSource, { name: 'PBKDF2' }, false, ['deriveKey']);
  const wrapKey = await s.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 600_000 },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await s.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, wrapKey, pkcs8 as BufferSource);
  return b64url(concat(salt, nonce, new Uint8Array(ct)));
}

/** Open a recovery backup with its code. Returns the pkcs8 of the identity key; import it with importIdentityKey. */
export async function openRecoveryBackup(backup: string, recoveryCode: string, s: Subtle = subtle()): Promise<Uint8Array> {
  const bytes = unb64url(backup);
  const salt = bytes.slice(0, 16);
  const nonce = bytes.slice(16, 28);
  const ct = bytes.slice(28);
  const base = await s.importKey('raw', unb64url(recoveryCode) as BufferSource, { name: 'PBKDF2' }, false, ['deriveKey']);
  const wrapKey = await s.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 600_000 },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  return new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, wrapKey, ct as BufferSource));
}

export async function importIdentityKey(pkcs8: Uint8Array, s: Subtle = subtle()): Promise<CryptoKey> {
  return s.importKey('pkcs8', pkcs8 as BufferSource, { name: 'Ed25519' }, true, ['sign']);
}

// ------------------------------------------------------------------ private-key store (IndexedDB, this device only)
function openDb(): Promise<IDBDatabase> {
  return new Promise((ok, bad) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => bad(req.error);
  });
}
async function idbPut(id: string, value: CryptoKey | Uint8Array): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((ok, bad) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, id);
      tx.oncomplete = () => ok();
      tx.onerror = () => bad(tx.error);
    });
  } finally {
    db.close();
  }
}
async function idbGet<T>(id: string): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((ok, bad) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
      req.onsuccess = () => ok(req.result as T | undefined);
      req.onerror = () => bad(req.error);
    });
  } finally {
    db.close();
  }
}
export const storeIdentityKey = (key: CryptoKey) => idbPut('identity', key);
export const getIdentityKey = () => idbGet<CryptoKey>('identity');
export const storeDeviceKey = (deviceId: string, key: CryptoKey) => idbPut(`device:${deviceId}`, key);
export const getDeviceKey = (deviceId: string) => idbGet<CryptoKey>(`device:${deviceId}`);
export const storeChannelKey = (threadId: string, version: number, raw: Uint8Array) => idbPut(`channel:${threadId}:${version}`, raw);
export const getChannelKey = async (threadId: string, version: number): Promise<Uint8Array | undefined> => {
  const v = await idbGet<Uint8Array | ArrayBuffer>(`channel:${threadId}:${version}`);
  // IndexedDB structured clone may hand back a view from another realm; normalize to this realm's Uint8Array.
  return v === undefined ? undefined : new Uint8Array(v instanceof ArrayBuffer ? v : v.buffer, v instanceof ArrayBuffer ? 0 : v.byteOffset, v instanceof ArrayBuffer ? v.byteLength : v.byteLength);
};
