import { createECDH } from 'node:crypto';

/**
 * VAPID key generation for Web Push (point 23). The admin no longer has to
 * create keys outside the system: on first activation the server generates a
 * P-256 key pair, stores the public key in the transport config and seals the
 * private key write-only (transport-settings). The public key is the
 * uncompressed EC point (0x04 || X || Y) in base64url, the private key is the
 * 32-byte scalar in base64url — exactly the shapes the stored VAPID settings
 * and the web-push sender already validate and use.
 */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const publicKey = ecdh.getPublicKey().toString('base64url');
  let priv = ecdh.getPrivateKey();
  if (priv.length < 32) priv = Buffer.concat([Buffer.alloc(32 - priv.length), priv]);
  return { publicKey, privateKey: priv.toString('base64url') };
}

export function isVapidPublicKey(v: string): boolean {
  if (!B64URL.test(v)) return false;
  try {
    const b = Buffer.from(v, 'base64url');
    return b.length === 65 && b[0] === 0x04;
  } catch {
    return false;
  }
}

export function isVapidPrivateKey(v: string): boolean {
  if (!B64URL.test(v)) return false;
  try {
    return Buffer.from(v, 'base64url').length === 32;
  } catch {
    return false;
  }
}

/** A generated pair is usable only when both halves have the exact VAPID shapes. */
export function vapidKeysUsable(k: VapidKeys): boolean {
  return isVapidPublicKey(k.publicKey) && isVapidPrivateKey(k.privateKey);
}
