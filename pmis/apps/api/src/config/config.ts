import { z } from 'zod';
import { parseEncKey } from '../auth/totp';
import { MasterKeys, parseMasterKeys } from '../documents/file-crypto';
import { parseContextKey } from '../db/session-context';
import { readEnvWithFallback } from './env-fallback';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // Database connections the API opens (Prisma connection_limit). Used only when DATABASE_URL has no connection_limit of its own. Keep it well under PostgreSQL max_connections.
  DB_POOL_SIZE: z.coerce.number().int().min(2).max(100).default(10),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('127.0.0.1'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  LOG_HMAC_KEY: z.string().min(16, 'LOG_HMAC_KEY must be at least 16 characters'),
  // 32 bytes (64 hex characters or base64): AES-256-GCM key for the TOTP secrets and base of the recovery-code hash key. Generate: openssl rand -hex 32
  TOTP_ENC_KEY: z.string().refine((v) => parseEncKey(v) !== null, 'TOTP_ENC_KEY must be 32 bytes: 64 hex characters (openssl rand -hex 32) or base64'),
  // Session context key (migration 0069, ADR 0003 section 6): 32 bytes as 64 hex characters. The API signs every transaction's context with it; the database holds the

  // same key in sham_context_keys and verifies. Generate once: openssl rand -hex 32. Never log it.
  SHAM_CONTEXT_KEY: z.string().refine((v) => parseContextKey(v) !== null, 'SHAM_CONTEXT_KEY must be 32 bytes as 64 hex characters (openssl rand -hex 32)'),
  PMIS_CONTEXT_KEY: z.string().optional(),

  // Daily job (owner answer Q84). Absent = on, except when NODE_ENV=test.
  JOBS_ENABLED: z.enum(['true', 'false']).optional(),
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
  // Web Push (item 13, contract 0.15.156). Off unless all three are set. The keys come only from the environment; the app never creates or stores them.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  // Outbound mail (owner answer Q167, migration 0055). Off when SMTP_HOST is empty: the queue then records what it would have sent.
  MAIL_PROVIDER: z.enum(['smtp', 'outlook']).optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  SMTP_TLS: z.enum(['starttls', 'tls', 'none']).optional(),
  SMTP_TLS_REJECT_UNAUTHORIZED: z.enum(['true', 'false']).optional(),
  SMTP_CA_FILE: z.string().optional(),
  SMTP_ALLOW_PLAIN_AUTH: z.enum(['true', 'false']).optional(),
  SMTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).optional(),
  SMTP_HELO_NAME: z.string().optional(),
  // Outbound mail through Microsoft 365 (AH-52): with MAIL_PROVIDER=outlook the outbox worker sends through Microsoft Graph sendMail instead of the
  // SMTP relay. The app registration needs the application permission Mail.Send; the secret never reaches a log or a screen.
  OUTLOOK_TENANT_ID: z.string().optional(),
  OUTLOOK_CLIENT_ID: z.string().optional(),
  OUTLOOK_CLIENT_SECRET: z.string().optional(),
  OUTLOOK_SENDER: z.string().optional(),
  OUTLOOK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).optional(),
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

export interface StorageConfig {
  driver: 's3' | 'local';
  /** Directory of the local driver (also created when it is missing). */
  localDir: string;
  s3?: { endpoint: string; bucket: string; accessKey: string; secretKey: string; region: string };
}

export interface MailConfig {
  enabled: boolean;
  /** `smtp` (the internal relay, the default) or `outlook` (Microsoft 365 through Microsoft Graph sendMail). */
  provider: 'smtp' | 'outlook';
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
  caFile?: string;
  timeoutMs: number;
  heloName: string;
  /** Set only when provider is `outlook`. */
  outlook?: OutlookMailConfig;
}

/** Microsoft 365 mail (AH-52): the app registration that sends, and the mailbox it sends as. */
export interface OutlookMailConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  /** The mailbox (user id or address) the mail is sent as. */
  sender: string;
  timeoutMs: number;
}

export interface WebPushConfig {
  enabled: boolean;
  publicKey: string;
  privateKey: string;
  subject: string;
}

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
  /** SHAM_CONTEXT_KEY (validated: 64 hex characters). Signs the session context of every transaction (migration 0069). */
  contextKey: string;
  /** Runs the daily job (SLA versions due, tentative-holiday reminder) at start-up and at 02:00 Africa/Tripoli. */
  jobsEnabled: boolean;
  webPush: WebPushConfig;
  /** Where document files and zip exports are kept. */
  storage: StorageConfig;
  /** Master keys of the envelope encryption of stored files (FILE_ENC_KEY). */
  fileEnc: MasterKeys;
  /** The virus scan of uploads. */
  scan: ScanConfig;
  /** Outbound mail (migration 0055). Absent or enabled=false: mails are recorded in the outbox as `logged`, never sent. */
  mail?: MailConfig;
  /** Base of the links in mails. */
  appBaseUrl?: string;
  /** Directory of the external anchor files of the integrity check. */
  anchorDir?: string;
}

const ADDR_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** "Sham PMIS <pmis@example.ly>" or "pmis@example.ly". Returns null when it is not one of the two forms (no line breaks, no quotes). */
export function parseFrom(v: string): { address: string; header: string } | null {
  const t = v.trim();
  const m = /^([^<>"\r\n]{1,80}?)\s*<([^<>\s]+)>$/.exec(t);
  if (m) {
    const name = (m[1] as string).trim();
    const address = m[2] as string;
    if (!ADDR_RE.test(address) || !/^[\p{L}\p{N} .,_()&'-]+$/u.test(name)) return null;
    return { address, header: `${name} <${address}>` };
  }
  return ADDR_RE.test(t) ? { address: t, header: t } : null;
}

/** Web Push is on only when the public key, the private key and the contact subject (mailto: or https:) are all set. A half-set configuration stays off. */
function webPushFrom(v: z.infer<typeof schema>): WebPushConfig {
  const e = (x: string | undefined): string => (x ?? '').trim();
  const publicKey = e(v.VAPID_PUBLIC_KEY), privateKey = e(v.VAPID_PRIVATE_KEY), subject = e(v.VAPID_SUBJECT);
  const ok = publicKey !== '' && privateKey !== '' && /^(mailto:|https:\/\/)/.test(subject);
  return ok ? { enabled: true, publicKey, privateKey, subject } : { enabled: false, publicKey: '', privateKey: '', subject: '' };
}

function mailFrom(v: z.infer<typeof schema>): MailConfig {
  const e = (x: string | undefined): string | undefined => (x && x.trim() !== '' ? x.trim() : undefined);
  if ((v.MAIL_PROVIDER ?? 'smtp') === 'outlook') {
    const problems: string[] = [];
    const tenantId = e(v.OUTLOOK_TENANT_ID);
    const clientId = e(v.OUTLOOK_CLIENT_ID);
    const clientSecret = v.OUTLOOK_CLIENT_SECRET && v.OUTLOOK_CLIENT_SECRET !== '' ? v.OUTLOOK_CLIENT_SECRET : undefined;
    const sender = e(v.OUTLOOK_SENDER) ? parseFrom(v.OUTLOOK_SENDER as string) : null;
    if (!tenantId) problems.push('OUTLOOK_TENANT_ID is required when MAIL_PROVIDER=outlook');
    if (!clientId) problems.push('OUTLOOK_CLIENT_ID is required when MAIL_PROVIDER=outlook');
    if (!clientSecret) problems.push('OUTLOOK_CLIENT_SECRET is required when MAIL_PROVIDER=outlook');
    if (!sender) problems.push('OUTLOOK_SENDER must be an address or "Name <address>" when MAIL_PROVIDER=outlook');
    if (problems.length) throw new Error(`Invalid configuration:\n${problems.map((p) => `  ${p}`).join('\n')}`);
    const timeoutMs = v.OUTLOOK_TIMEOUT_MS ?? 15_000;
    return {
      enabled: true, provider: 'outlook', host: '', port: 443, tls: 'tls', fromAddress: (sender as { address: string }).address,
      fromHeader: (sender as { header: string }).header, rejectUnauthorized: true, timeoutMs, heloName: 'sham.localdomain',
      outlook: { tenantId: tenantId as string, clientId: clientId as string, clientSecret: clientSecret as string, sender: (sender as { address: string }).address, timeoutMs },
    };
  }
  const host = e(v.SMTP_HOST);
  const tls = v.SMTP_TLS ?? (v.SMTP_PORT === 465 ? 'tls' : 'starttls');
  const base = {
    host: host ?? '', port: v.SMTP_PORT ?? (tls === 'tls' ? 465 : 587), tls, rejectUnauthorized: v.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false',
    caFile: e(v.SMTP_CA_FILE), timeoutMs: v.SMTP_TIMEOUT_MS ?? 15_000, heloName: e(v.SMTP_HELO_NAME) ?? 'sham.localdomain',
  } as const;
  if (!host) return { ...base, enabled: false, provider: 'smtp', fromAddress: '', fromHeader: '' };
  const problems: string[] = [];
  const from = e(v.SMTP_FROM) ? parseFrom(v.SMTP_FROM as string) : null;
  if (!from) problems.push('SMTP_FROM must be an address or "Name <address>" when SMTP_HOST is set');
  const user = e(v.SMTP_USER);
  const pass = v.SMTP_PASS && v.SMTP_PASS !== '' ? v.SMTP_PASS : undefined;
  if ((user === undefined) !== (pass === undefined)) problems.push('SMTP_USER and SMTP_PASS go together (both or neither)');
  if (user && tls === 'none' && v.SMTP_ALLOW_PLAIN_AUTH !== 'true') {
    problems.push('SMTP_TLS=none would send the SMTP password in clear: use starttls or tls, or set SMTP_ALLOW_PLAIN_AUTH=true for a relay on the same host');
  }
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(base.heloName)) problems.push('SMTP_HELO_NAME must be a host name');
  if (problems.length) throw new Error(`Invalid configuration:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  return { ...base, enabled: true, provider: 'smtp', user, pass, fromAddress: (from as { address: string }).address, fromHeader: (from as { header: string }).header };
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
    throw new Error(`Invalid configuration:\n  FILE_ENC_KEY: ${e instanceof Error ? e.message : 'invalid'}`);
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
    contextKey: v.SHAM_CONTEXT_KEY.trim(),
    jobsEnabled: v.JOBS_ENABLED === undefined ? v.NODE_ENV !== 'test' : v.JOBS_ENABLED === 'true',
    storage: storageFrom(v),
    fileEnc: fileEncFrom(v),
    scan: scanFrom(v),
    mail: mailFrom(v),
    webPush: webPushFrom(v),
    appBaseUrl: (() => { const u = (v.APP_BASE_URL ?? '').trim() || (v.APP_URL ?? '').trim(); return u ? u.replace(/\/+$/, '') : undefined; })(),
    anchorDir: v.LOG_ANCHOR_DIR && v.LOG_ANCHOR_DIR.trim() !== '' ? v.LOG_ANCHOR_DIR.trim() : undefined,
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
