/**
 * VAPID key generation for Settings > Alerts > Web push (audit gap #6).
 *
 * The pair is generated here, in the admin's browser, with Web Crypto (ECDH P-256) — the same curve the
 * web-push sender uses. Generation fills the Settings entry fields; saving then stores the private key
 * sealed and write-only, and switching on and saving activates web push with no server file and no
 * restart. The server never creates keys.
 */

export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

/** base64url without padding (the form the VAPID key fields take). */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Generate a fresh VAPID key pair. The public key is the 65-byte uncompressed P-256 point (87 base64url
 * characters); the private key is the 32-byte scalar (43 base64url characters). Throws when Web Crypto is
 * unavailable (a secure context is required: https or localhost).
 */
export async function generateVapidKeyPair(subtle?: SubtleCrypto): Promise<VapidKeyPair> {
  const s = subtle ?? (typeof crypto !== 'undefined' ? crypto.subtle : undefined);
  if (!s) throw new Error('Web Crypto is not available in this browser: VAPID keys need a secure context (https or localhost).');
  const pair = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = await s.exportKey('raw', pair.publicKey);
  const priv = await s.exportKey('jwk', pair.privateKey);
  if (!priv.d) throw new Error('The generated private key could not be read.');
  return { publicKey: bytesToBase64Url(new Uint8Array(pub)), privateKey: priv.d };
}
