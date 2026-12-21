import { z } from 'zod';
import { parseEncKey } from '../common/totp';
import { MasterKeys, parseMasterKeys } from './file-crypto';
import { parseContextKey } from '../common/session-context';
import { readEnvWithFallback } from '../common/env-fallback';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // Database connections the API opens: the pg Pool `max` (Prisma 7 driver adapter; a connection_limit URL parameter is ignored by pg). Keep it well under PostgreSQL max_connections.
  DB_POOL_SIZE: z.coerce.number().int().min(2).max(100).default(10),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('127.0.0.1'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  LOG_HMAC_KEY: z.string().min(16, 'LOG_HMAC_KEY must be at least 16 characters'),
  // 32 bytes (64 hex characters or base64): AES-256-GCM key for the TOTP secrets and base of the recovery-code hash key. Generate: openssl rand -hex 32
  TOTP_ENC_KEY: z.string().refine((v) => parseEncKey(v) !== null, 'TOTP_ENC_KEY must be 32 bytes: 64 hex characters (openssl rand -hex 32) or base64'),
  // TEST2-20261218-09 (B09): integration secrets get their own key, separate from the TOTP key, so rotating or
  // leaking one does not touch the other. Optional for existing installs: while unset, a domain-separated key
  // is derived from TOTP_ENC_KEY (HKDF, never the TOTP key itself); once set, new secrets encrypt under it and
  // old ones still decrypt through the derived/legacy fallbacks until re-saved. The installer and setup.sh
  // write a dedicated value. Generate: openssl rand -hex 32
  INTEGRATION_ENC_KEY: z.string().refine((v) => v.trim() === '' || parseEncKey(v) !== null, 'INTEGRATION_ENC_KEY must be 32 bytes: 64 hex characters (openssl rand -hex 32) or base64').optional(),
  // Session context key (migration 0069, ADR 0003 section 6): 32 bytes as 64 hex characters. The API signs every transaction's context with it; the database holds the

  // same key in sham_context_keys and verifies. Generate once: openssl rand -hex 32. Never log it.
  SHAM_CONTEXT_KEY: z.string().refine((v) => parseContextKey(v) !== null, 'SHAM_CONTEXT_KEY must be 32 bytes as 64 hex characters (openssl rand -hex 32)'),
  PMIS_CONTEXT_KEY: z.string().optional(),

  // Daily job (owner answer Q84). Absent = on, except when NODE_ENV=test.
  JOBS_ENABLED: z.enum(['true', 'false']).optional(),
  // Report2 A1: which half of the system this process is. Absent = 'all' (the historical single process: HTTP + every background loop),
  // so an existing deployment changes nothing until it opts in. 'api' serves HTTP only (no loop timers); 'worker' runs the loops and
  // opens no HTTP port. An unknown value refuses to start instead of silently running the wrong half.
  PROCESS_ROLE: z.enum(['api', 'worker', 'all']).default('all'),
  // Document storage (ADR 0008). S3-compatible object storage (MinIO on-prem) when all of S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY and S3_SECRET_KEY are set;
  // otherwise a directory on local disk (small installs and tests).
  S3_ENDPOINT: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  STORAGE_DIR: z.string().optional(),
  // Encryption at rest (migration 0048, ADR 0008 amendment): the active master key, its id, and the earlier keys kept while data keys are rewrapped.
  FILE_ENC_KEY: z.string().min(1, 'FILE_ENC_KEY is required (openssl rand -hex 32)'),
  FILE_ENC_KEY_ID: z.string().optional(),
  FILE_ENC_OLD_KEYS: z.string().optional(),
  // Virus scan (owner answer Q134). MALWARE_SCAN=clamd scans every upload with clamd (CLAMD_SOCKET, or CLAMD_HOST and CLAMD_PORT).
  // SCAN_FAILURE decides what happens when clamd is unreachable: fail_closed refuses the upload (503), fail_open stores it and flags it for rescan.
  MALWARE_SCAN: z.enum(['off', 'clamd']).optional(),
  CLAMD_SOCKET: z.string().optional(),
  CLAMD_HOST: z.string().optional(),
  CLAMD_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  CLAMD_TIMEOUT_MS: z.coerce.number().int().min(1000).max(900000).optional(),
  SCAN_FAILURE: z.enum(['fail_closed', 'fail_open']).optional(),
  // Web Push (item 13, contract 0.15.156) and outbound mail activate only from
  // Settings (migration 12412): there is no server-environment fallback, so
  // VAPID_* / SMTP_* environment values are ignored and both channels stay
  // off (fail-closed) until an admin enters and switches them on in Settings.
  // Push registration status (AUTO-ACT-SMTP-VAPID-JOBS, contract 0.15.9496): the Firebase project (its Web Push certificate is the VAPID key pair)
  // and the Supabase project registration, read for status only; each is off until its own set is complete and the values never leave the server.
  // Web Push itself activates from Settings (migration 12412); these slots only report the external registrations.
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  // Connect Mobile push (9732). The provider keys are normally entered by an admin in Settings (sealed in the
  // database); these environment values are the fallback for installs that keep keys out of the database.
  APNS_PRIVATE_KEY: z.string().optional(),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
  // Base of the links in mails, for example https://pmis.sham.local (no trailing slash). Empty: the links stay relative.
  APP_BASE_URL: z.string().optional(),
  APP_URL: z.string().optional(),
  // The chain heads of the nightly integrity check are appended here (Q171): keep it outside the database and copy it off the server.
  LOG_ANCHOR_DIR: z.string().optional(),
});

export interface ScanConfig {
  mode: 'off' | 'clamd';
  socket?: string;
  host: string;
  port: number;
  timeoutMs: number;
  onFailure: 'fail_closed' | 'fail_open';
}

interface StorageConfig {
  driver: 's3' | 'local';
  /** Directory of the local driver (also created when it is missing). */
  localDir: string;
  s3?: { endpoint: string; bucket: string; accessKey: string; secretKey: string; region: string };
}

export interface MailConfig {
  enabled: boolean;
  host: string;
  port: number;
  /** starttls (upgrade on the plain port, refused when the server does not offer it), tls (implicit TLS, port 465) or none. */
  tls: 'starttls' | 'tls' | 'none';
  user?: string;
  pass?: string;
  /** The address in MAIL FROM, and the From header (with the display name when one was given). */
  fromAddress: string;
  fromHeader: string;
  rejectUnauthorized: boolean;
  /** Explicit admin consent (Settings allow_plain_auth) to send AUTH over an unencrypted tls:'none' connection; without it mail fails closed. */
  allowPlainAuth?: boolean;
  caFile?: string;
  timeoutMs: number;
  heloName: string;
}

interface MobilePushConfig {
  /** APNs .p8 private key (PEM), environment fallback only. */
  apnsPrivateKey: string;
  /** FCM service-account JSON, environment fallback only. */
  fcmServiceAccountJson: string;
}

/** AUTO-ACT-SMTP-VAPID-JOBS (contract 0.15.9496): the external registrations Web Push delivery depends on, status only; never shown beyond identity. */
export interface PushRegistrationConfig {
  firebase: { registered: boolean; projectId: string; clientEmail: string; privateKey: string };
  supabase: { registered: boolean; url: string; anonKey: string };
}

export interface WebPushConfig {
  enabled: boolean;
  publicKey: string;
  privateKey: string;
  subject: string;

}

type ProcessRole = 'api' | 'worker' | 'all';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  /** Database connections the API opens when the URL names none (DB_POOL_SIZE, default 10). Unset in tests: Prisma's own default applies. */
  dbPoolSize?: number;
  port: number;
  host: string;
  cookieSecure: boolean;
  logHmacKey: string;
  /** Raw text of TOTP_ENC_KEY (validated: 32 bytes). */
  totpEncKey: string;
  /** Raw text of INTEGRATION_ENC_KEY (validated: 32 bytes) when set; absent/empty derives a domain-separated key from TOTP_ENC_KEY (B09). Test literals may omit it. */
  integrationEncKey?: string;
  /** SHAM_CONTEXT_KEY (validated: 64 hex characters). Signs the session context of every transaction (migration 0069). */
  contextKey: string;
  /** Runs the daily job (SLA versions due, tentative-holiday reminder) at start-up and at 02:00 Africa/Tripoli. False in the api role. */
  jobsEnabled: boolean;
  /** PROCESS_ROLE (default 'all'); loadConfig always sets it, test literals may omit it (treated as 'all'). */
  processRole?: ProcessRole;
  /** Push provider registration status (9496). Optional: test literals may omit it (treated as nothing registered). */
  pushRegistration?: PushRegistrationConfig;
  /** Connect Mobile push environment fallback keys (9732). Optional: test literals may omit it. */
  mobilePush?: MobilePushConfig;
  /** Where document files and zip exports are kept. */
  storage: StorageConfig;
  /** Master keys of the envelope encryption of stored files (FILE_ENC_KEY). */
  fileEnc: MasterKeys;
  /** The virus scan of uploads. */
  scan: ScanConfig;
  /** Base of the links in mails. */
  appBaseUrl?: string;
  /** Directory of the external anchor files of the integrity check. */
  anchorDir?: string;
}

/** Fail-closed SMTP-off value: mail reads its active values only from Settings (12412); AppConfig carries no mail/Web Push environment values at all. DISABLED_MAIL is the one shared SMTP-off value (MailService imports it; no second copy). */
export const DISABLED_MAIL: MailConfig = {
  enabled: false, host: '', port: 587, tls: 'starttls', fromAddress: '', fromHeader: '',
  rejectUnauthorized: true, timeoutMs: 15_000, heloName: 'sham.localdomain',
};

/** The Firebase and Supabase registrations (AUTO-ACT). Each is registered only when its own set is complete; a half-set registration stays off. */
function pushRegistrationFrom(v: z.infer<typeof schema>): PushRegistrationConfig {
  const e = (x: string | undefined): string => (x ?? '').trim();
  const projectId = e(v.FIREBASE_PROJECT_ID), clientEmail = e(v.FIREBASE_CLIENT_EMAIL), privateKey = v.FIREBASE_PRIVATE_KEY && v.FIREBASE_PRIVATE_KEY.trim() !== '' ? v.FIREBASE_PRIVATE_KEY : '';
  const supaUrl = e(v.SUPABASE_URL), anonKey = e(v.SUPABASE_ANON_KEY);
  const problems: string[] = [];
  if (supaUrl !== '' && !/^https:\/\/[A-Za-z0-9.-]+(\.[A-Za-z]{2,})(:\d{1,5})?(\/.*)?$/.test(supaUrl)) problems.push('SUPABASE_URL must be an https URL');
  if (clientEmail !== '' && !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(clientEmail)) problems.push('FIREBASE_CLIENT_EMAIL must be an email address');
  if (problems.length) throw new Error(`Invalid configuration:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  return {
    firebase: projectId !== '' && clientEmail !== '' && privateKey !== ''
      ? { registered: true, projectId, clientEmail, privateKey }
      : { registered: false, projectId: '', clientEmail: '', privateKey: '' },
    supabase: supaUrl !== '' && anonKey !== ''
      ? { registered: true, url: supaUrl, anonKey }
      : { registered: false, url: '', anonKey: '' },
  };
}

function storageFrom(v: z.infer<typeof schema>): StorageConfig {
  const localDir = v.STORAGE_DIR && v.STORAGE_DIR.trim() !== '' ? v.STORAGE_DIR : './storage';
  const e = (x: string | undefined): string | undefined => (x && x.trim() !== '' ? x.trim() : undefined);
  const endpoint = e(v.S3_ENDPOINT), bucket = e(v.S3_BUCKET), accessKey = e(v.S3_ACCESS_KEY), secretKey = e(v.S3_SECRET_KEY);
  const some = [endpoint, bucket, accessKey, secretKey].filter((x) => x !== undefined).length;
  if (some > 0 && some < 4) {
    throw new Error('Invalid configuration:\n  S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY and S3_SECRET_KEY must all be set to use S3 storage (or none, for local disk)');
  }
  if (endpoint && bucket && accessKey && secretKey) return { driver: 's3', localDir, s3: { endpoint, bucket, accessKey, secretKey, region: v.S3_REGION } };
  return { driver: 'local', localDir };
}

function fileEncFrom(v: z.infer<typeof schema>): MasterKeys {
  try {
    return parseMasterKeys({ FILE_ENC_KEY: v.FILE_ENC_KEY, FILE_ENC_KEY_ID: v.FILE_ENC_KEY_ID, FILE_ENC_OLD_KEYS: v.FILE_ENC_OLD_KEYS });
  } catch (e) {
    throw new Error(`Invalid configuration:\n  FILE_ENC_KEY: ${e instanceof Error ? e.message : 'invalid'}`, { cause: e });
  }
}

function scanFrom(v: z.infer<typeof schema>): ScanConfig {
  const socket = v.CLAMD_SOCKET && v.CLAMD_SOCKET.trim() !== '' ? v.CLAMD_SOCKET.trim() : undefined;
  return {
    mode: v.MALWARE_SCAN ?? 'off',
    socket,
    host: v.CLAMD_HOST && v.CLAMD_HOST.trim() !== '' ? v.CLAMD_HOST.trim() : '127.0.0.1',
    port: v.CLAMD_PORT ?? 3310,
    timeoutMs: v.CLAMD_TIMEOUT_MS ?? 120_000,
    onFailure: v.SCAN_FAILURE ?? 'fail_closed',
  };
}

/** Reads the settings from the environment only. Throws one readable error listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const resolved = { ...env };
  if (resolved.SHAM_CONTEXT_KEY === undefined || resolved.SHAM_CONTEXT_KEY === '') {
    const old = readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY', env);
    if (old !== undefined) resolved.SHAM_CONTEXT_KEY = old;
  }
  const parsed = schema.safeParse(resolved);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(env)'}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const v = parsed.data;
  return {
    nodeEnv: v.NODE_ENV,
    databaseUrl: v.DATABASE_URL,
    dbPoolSize: v.DB_POOL_SIZE,
    port: v.PORT,
    host: v.HOST,
    cookieSecure: v.COOKIE_SECURE,
    logHmacKey: v.LOG_HMAC_KEY,
    totpEncKey: v.TOTP_ENC_KEY,
    integrationEncKey: v.INTEGRATION_ENC_KEY && v.INTEGRATION_ENC_KEY.trim() !== '' ? v.INTEGRATION_ENC_KEY : undefined,
    contextKey: v.SHAM_CONTEXT_KEY.trim(),
    processRole: v.PROCESS_ROLE,
    jobsEnabled: v.PROCESS_ROLE !== 'api' && (v.JOBS_ENABLED === undefined ? v.NODE_ENV !== 'test' : v.JOBS_ENABLED === 'true'),
    storage: storageFrom(v),
    fileEnc: fileEncFrom(v),
    scan: scanFrom(v),
    pushRegistration: pushRegistrationFrom(v),
    mobilePush: { apnsPrivateKey: (v.APNS_PRIVATE_KEY ?? '').trim(), fcmServiceAccountJson: (v.FCM_SERVICE_ACCOUNT_JSON ?? '').trim() },
    appBaseUrl: (() => { const u = (v.APP_BASE_URL ?? '').trim() || (v.APP_URL ?? '').trim(); return u ? u.replace(/([^/])\/+$/, '$1') : undefined; })(),
    anchorDir: v.LOG_ANCHOR_DIR && v.LOG_ANCHOR_DIR.trim() !== '' ? v.LOG_ANCHOR_DIR.trim() : undefined,
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
