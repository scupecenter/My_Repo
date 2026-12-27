import { createCipheriv, createDecipheriv, createSign, hkdfSync, randomBytes } from 'node:crypto';
import { parseEncKey } from '../common/totp';

/**
 * Connect Mobile push provider keys (migration 9732). An admin enters the APNs .p8 key or the FCM service-account
 * JSON in Settings; the API seals it with AES-256-GCM under a key derived from TOTP_ENC_KEY (HKDF, own label) before
 * it reaches the database, and unseals it only inside the sender. No door returns a key to a person, and the audit
 * row records only that a key was entered or cleared. Environment values (APNS_PRIVATE_KEY,
 * FCM_SERVICE_ACCOUNT_JSON) are the fallback for installs that keep keys out of the database, like the VAPID keys.
 */

const HKDF_LABEL = 'connect-mobile-push-keys-v1';

function sealingKey(totpEncKey: string): Buffer {
  const master = parseEncKey(totpEncKey);
  if (!master) throw new Error('push key sealing is not configured');
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), HKDF_LABEL, 32));
}

/** Seals one provider key for storage. The provider name is authenticated data, so a sealed APNs key cannot be replayed as the FCM key. */
export function sealPushKey(totpEncKey: string, provider: 'apns' | 'fcm' | 'google_services' | 'ios_certificate' | 'ios_profile' | 'github_token', plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', sealingKey(totpEncKey), iv);
  c.setAAD(Buffer.from(`connect-mobile:${provider}`));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url')}`;
}

export function openPushKey(totpEncKey: string, provider: 'apns' | 'fcm' | 'google_services' | 'ios_certificate' | 'ios_profile' | 'github_token', sealed: string): string {
  if (!sealed.startsWith('v1:')) throw new Error('unknown sealed push key envelope');
  const raw = Buffer.from(sealed.slice(3), 'base64url');
  if (raw.length < 12 + 16 + 1) throw new Error('short sealed push key envelope');
  const d = createDecipheriv('aes-256-gcm', sealingKey(totpEncKey), raw.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(`connect-mobile:${provider}`));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

const b64url = (v: Buffer | string): string => Buffer.from(v).toString('base64url');

/** A PEM key as entered in Settings or the environment: real newlines, or the literal \n of a one-line value. */
export function normalisePem(raw: string): string {
  const t = raw.trim().replace(/\\n/g, '\n');
  return t.endsWith('\n') ? t : `${t}\n`;
}

/**
 * The APNs provider token: ES256 JWT, header kid = the key id, claims iss = the team id and iat = now.
 * Apple accepts one token for up to an hour; the sender caches it for fifty minutes.
 */
export function apnsProviderToken(teamId: string, keyId: string, privateKeyPem: string, nowSeconds: number): string {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const body = b64url(JSON.stringify({ iss: teamId, iat: nowSeconds }));
  const signer = createSign('SHA256');
  signer.update(`${head}.${body}`);
  const sig = signer.sign({ key: normalisePem(privateKeyPem), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64url(sig)}`;
}

export interface FcmServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
}

/** Parses the FCM service-account JSON an admin enters. Returns null for anything that is not that shape. */
export function parseFcmServiceAccount(raw: string): FcmServiceAccount | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const projectId = typeof v.project_id === 'string' ? v.project_id.trim() : '';
    const clientEmail = typeof v.client_email === 'string' ? v.client_email.trim() : '';
    const privateKey = typeof v.private_key === 'string' ? v.private_key : '';
    if (!/^[a-z0-9-]{1,64}$/.test(projectId) || !clientEmail.includes('@') || !privateKey.includes('PRIVATE KEY')) return null;
    return { projectId, clientEmail, privateKeyPem: normalisePem(privateKey) };
  } catch {
    return null;
  }
}

/** The Google OAuth2 assertion for the FCM HTTP v1 API: RS256 JWT exchanged at oauth2.googleapis.com/token. */
export function fcmOAuthAssertion(account: FcmServiceAccount, nowSeconds: number): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({
    iss: account.clientEmail,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${body}`);
  return `${head}.${body}.${b64url(signer.sign(account.privateKeyPem))}`;
}

/** The only fields a mobile push carries: type and IDs. The content is fetched after sign-in. */
export interface MobilePushData {
  type: string;
  entityId: string;
  routeId: string;
}

const GENERIC_TITLE = 'Connect';
const GENERIC_BODY = 'You have a new notification';

/** The APNs payload: a fixed generic alert plus the IDs-only data. No record content ever leaves the server. */
export function apnsPayload(data: MobilePushData): string {
  return JSON.stringify({
    aps: { alert: { title: GENERIC_TITLE, body: GENERIC_BODY }, sound: 'default', badge: 1 },
    type: data.type,
    entityId: data.entityId,
    routeId: data.routeId,
  });
}

/** The FCM HTTP v1 message: a fixed generic notification plus the IDs-only data. */
export function fcmMessage(token: string, data: MobilePushData): Record<string, unknown> {
  return {
    message: {
      token,
      notification: { title: GENERIC_TITLE, body: GENERIC_BODY },
      data: { type: data.type, entityId: data.entityId, routeId: data.routeId },
      android: { priority: 'high', notification: { channel_id: 'connect_notifications' } },
    },
  };
}
