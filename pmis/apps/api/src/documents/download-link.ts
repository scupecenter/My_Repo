import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * Short signed download links (file protection item 9, 2026-12-16). A signed
 * link lets the holder download one file for a few minutes without a session
 * (mobile WebView, a mail recipient the admin chose to share with): the token
 * binds the file id, an expiry and a one-time nonce under HMAC-SHA256 with a
 * key derived from the install secret by domain separation, so a link cannot
 * be forged, retargeted to another file, or extended. Creation still needs
 * the download right on the file; redemption checks the signature, the
 * expiry and (when the setting is on) that the nonce was never redeemed,
 * then serves the bytes with the safe download headers (attachment,
 * nosniff, no-store). The storage key never appears in the link.
 */
export interface DownloadLinkPayload {
  file_id: string;
  /** Expiry, epoch seconds. */
  exp: number;
  nonce: string;
  purpose: 'download';
}

const b64url = (b: Buffer): string => b.toString('base64url');

function linkKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('sham:download-link:v1').digest();
}

function sign(secret: string, body: string): string {
  return b64url(createHmac('sha256', linkKey(secret)).update(body).digest());
}

/** Mints a token for one file, valid `ttlMinutes` (clamped 1..1440; the setting default is 15). */
export function mintDownloadLink(
  secret: string,
  fileId: string,
  ttlMinutes: number,
  now: Date = new Date(),
): { token: string; expires_at: string; nonce: string } {
  const ttl = Math.min(1440, Math.max(1, Math.floor(ttlMinutes) || 15));
  const payload: DownloadLinkPayload = {
    file_id: fileId,
    exp: Math.floor(now.getTime() / 1000) + ttl * 60,
    nonce: randomUUID(),
    purpose: 'download',
  };
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  return {
    token: `${body}.${sign(secret, body)}`,
    expires_at: new Date(payload.exp * 1000).toISOString(),
    nonce: payload.nonce,
  };
}

export type DownloadLinkVerdict =
  | { ok: true; payload: DownloadLinkPayload }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' | 'wrong_purpose' };

/** Verifies signature (constant time), purpose and expiry. One-time redemption is the caller's store check. */
export function verifyDownloadLink(secret: string, token: string, now: Date = new Date()): DownloadLinkVerdict {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'malformed' };
  const [body, given] = parts as [string, string];
  const expected = sign(secret, body);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'bad_signature' };
  let payload: DownloadLinkPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DownloadLinkPayload;
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (payload.purpose !== 'download' || typeof payload.file_id !== 'string' || typeof payload.nonce !== 'string') {
    return { ok: false, reason: 'wrong_purpose' };
  }
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now.getTime()) return { ok: false, reason: 'expired' };
  return { ok: true, payload };
}
