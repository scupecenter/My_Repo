import { z } from 'zod';
import { parseEncKey } from '../common/totp';
import { parseMasterKeys, type MasterKeys } from './file-crypto';
import { parseContextKey } from '../common/session-context';
import { readEnvWithFallback } from '../common/infra-env';
import type { TrustAnchors } from '../common/trust-anchors';
import { readFileSync } from 'node:fs';
import { assertTrustBundleForBoot, parseTrustBundle, type TrustBundle } from '../common/release-trust';
import type { AiOperatorLock } from '../common/operator-lock';
import type { ScanConfig } from '../common/scan-config';

export type { ScanConfig } from '../common/scan-config';
import { assertProductionGuard, httpSecurityFromEnv, secretIsWeak, type HttpSecuritySettings } from '../security/http-security';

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
  // Encryption at rest (ARC-06): FILE_ENC_KEY is the base file master ring
  // (installer-written, k1 by default) so stored files stay readable across
  // restarts and in every process; the trust seal vault key joins it as
  // vault1 on unlock and never replaces or removes the env keys.
  FILE_ENC_KEY: z.string().optional(),
  FILE_ENC_KEY_ID: z.string().optional(),
  FILE_ENC_OLD_KEYS: z.string().optional(),
  // Virus scan (owner answer Q134; file protection item 1, 2026-12-16: ON by default at install). MALWARE_SCAN=clamd (the default) scans every upload with clamd (CLAMD_SOCKET, or CLAMD_HOST and CLAMD_PORT); only an explicit MALWARE_SCAN=off turns the scanner off, and uploads then store as `unscanned`, never `clean`.
  // SCAN_FAILURE decides what happens when clamd is unreachable: fail_closed refuses the upload (503), fail_open stores it and flags it for rescan.
  // FT-42/INT-14 Jira sync: no Jira environment variables; the connection lives in the sealed
  // Settings integration connection. The system-values group `jira` switches it on and tunes it.
  MALWARE_SCAN: z.enum(['off', 'clamd']).optional(),
  CLAMD_SOCKET: z.string().optional(),
  CLAMD_HOST: z.string().optional(),
  CLAMD_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  CLAMD_TIMEOUT_MS: z.coerce.number().int().min(1000).max(900000).optional(),
  SCAN_FAILURE: z.enum(['fail_closed', 'fail_open']).optional(),
  // Page policy apply (SEC-3, migration 1121): the API writes the chosen mode here and the systemd unit the csp path unit applies it to nginx. Default $CONF_DIR/csp-mode.
  CSP_STATE_FILE: z.string().optional(),
  // SEC27-05 (migration 202701020101): the API writes the Settings header values here and the systemd unit the http-headers path unit applies them to the nginx include. Default $CONF_DIR/http-headers.
  HTTP_HEADERS_STATE_FILE: z.string().optional(),
  // SEC27-05/06: browser security headers + CORS, settings-driven (see security/http-security.ts).
  // CORS_ALLOWED_ORIGINS is EMPTY by default: no cross-origin browser read is granted until exact origins are listed.
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  PERMISSIONS_POLICY: z.string().optional(),
  CROSS_ORIGIN_OPENER_POLICY: z.string().optional(),
  CROSS_ORIGIN_EMBEDDER_POLICY: z.string().optional(),
  CROSS_ORIGIN_RESOURCE_POLICY: z.string().optional(),
  // Web Push (item 13, contract 0.15.156). Off unless all three are set. The keys come only from the environment; the app never creates or stores them.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  // Connect Mobile push (9732). The provider keys are normally entered by an admin in Settings (sealed in the
  // database); these environment values are the fallback for installs that keep keys out of the database.
  APNS_PRIVATE_KEY: z.string().optional(),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
  // Outbound mail (owner answer Q167, migration 0055). Off when SMTP_HOST is empty: the queue then records what it would have sent.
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
  // Base of the links in mails, for example https://workspace.example.local (no trailing slash). Empty: the links stay relative.
  APP_PUBLIC_URL: z.string().optional(),
  // Functional tuning never lives here: it is a settings_registry value
  // with a production consumer (dashboard.cache_ttl_ms in 9999999 is the
  // last one moved out of this schema).
  // Exact hosts an operator allowlisted for legitimate private/on-prem
  // targets, comma-separated. Operator-owned on purpose: an admin-editable
  // setting would let a settings writer widen the SSRF boundary.
  MAIL_HOST_ALLOWLIST: z.string().optional(),
  APP_BASE_URL: z.string().optional(),
  APP_URL: z.string().optional(),
  // The chain heads of the nightly integrity check are appended here (Q171): keep it outside the database and copy it off the server.
  LOG_ANCHOR_DIR: z.string().optional(),
  CREDENTIALS_DIRECTORY: z.string().optional(),
  // Infrastructure / trust-anchor values (9999999 env closure): operator-owned
  // paths and public keys that must never become admin-editable settings.
  // loadConfig is their one reader; app.factory installs them into
  // common/trust-anchors for the pure license/integrity/signing modules.
  // Legacy deployment names are resolved to these neutral names in
  // loadConfig below, so existing env files keep working.
  OPENSSL_BIN: z.string().optional(),
  OCR_LANG_PATH: z.string().optional(),
  VENDOR_PUBLIC_KEY_PEM: z.string().optional(),
  VENDOR_PUBLIC_KEY_PATH: z.string().optional(),
  INTEGRITY_MANIFEST_STATUS_PATH: z.string().optional(),
  CODE_ROOT: z.string().optional(),
  INTEGRITY_PUBLIC_KEY_PATH: z.string().optional(),
  INTEGRITY_MANIFEST_PATH: z.string().optional(),
  UPDATE_DESCRIPTOR_PATH: z.string().optional(),
  // ARC-21: public trust bundle path (trust-bundle.json, public keys only)
  // and the explicit development/test REPLACE bypass flag. A missing or
  // empty bundle degrades health and refuses packages; it never blocks boot.
  TRUST_BUNDLE_PATH: z.string().optional(),
  ALLOW_REPLACE_TRUST_DEV: z.enum(['true', 'false']).optional(),
  // Dedicated Excel template signing secret and verify-only rotation keys:
  // infrastructure secrets, never registry values.
  EXCEL_SIGNING_KEY: z.string().optional(),
  EXCEL_SIGNING_OLD_KEYS: z.string().optional(),
  // AI operator lock environment override: narrowing only over the
  // ai.actions.operator_lock registry value (see common/operator-lock).
  AI_ACTIONS_ENV_LOCK: z.string().optional(),
  AI_ACTIONS_COST_CAP_PER_DAY: z.coerce.number().min(0).max(1_000_000_000).optional(),
  AI_ACTIONS_CIRCUIT_BREAKER: z.string().optional(),
  // ARCH46-33: external audit anchor destination (https) and its HMAC secret, sealed in the server
  // configuration and never shown on a screen. Settings > Security > Limits switches it on/off,
  // decides whether a failed external anchor fails the integrity run, and sets local retention.
  LOG_ANCHOR_EXTERNAL_URL: z.string().optional(),
  LOG_ANCHOR_EXTERNAL_SECRET: z.string().optional(),
});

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
  webPush: WebPushConfig;
  /** Connect Mobile push environment fallback keys (9732). Optional: test literals may omit it. */
  mobilePush?: MobilePushConfig;
  /** Where document files and zip exports are kept. */
  storage: StorageConfig;
  /** Master keys of stored files: the FILE_ENC_KEY base ring, plus vault1 while the seal vault is unlocked. */
  fileEnc: MasterKeys;
  /** The virus scan of uploads. */
  scan: ScanConfig;
  /** FT-42 (0.15.7230): the Jira connection of the inbound mirror, from the environment, never the database. */
  jira?: JiraConfig;
  /** Where the page policy mode is written for the systemd apply unit (CSP_STATE_FILE, default $CONF_DIR/csp-mode). */
  cspStateFile?: string;
  /** Where the Settings header values are written for the systemd apply unit (HTTP_HEADERS_STATE_FILE, default $CONF_DIR/http-headers). */
  httpHeadersStateFile?: string;
  /** SEC27-05/06 headers + CORS settings. Optional: test literals may omit it (safe defaults apply). */
  httpSecurity?: HttpSecuritySettings;
  /** Production-guard facts (names only): weak/development secrets and debug switches found in the environment. */
  guardFacts?: { weakSecrets: string[]; debugSwitches: string[] };
  /** Outbound mail (migration 0055). Absent or enabled=false: mails are recorded in the outbox as `logged`, never sent. */
  mail?: MailConfig;
  /** Base of the links in mails. */
  appBaseUrl?: string;
  /** Exact private/on-prem mail hosts the operator allowlisted (MAIL_HOST_ALLOWLIST). */
  mailHostAllowlist?: string[];
  /** Directory of the external anchor files of the integrity check. */
  anchorDir?: string;
  /** systemd credentials directory (CREDENTIALS_DIRECTORY), for the systemd-credential KEK provider. */
  credentialsDirectory?: string;
  /** Operator trust anchors / integrity paths (never admin settings). */
  trustAnchors?: TrustAnchors;
  /** Operator OCR language-data directory override. */
  ocrLangPath?: string;
  /** Dedicated Excel template signing secret (infrastructure secret). */
  excelSigningKey?: string;
  /** Verify-only Excel template signing rotation keys. */
  excelSigningOldKeys?: string[];
  /** Narrowing-only AI operator lock environment override. */
  aiOperatorEnvLock?: AiOperatorLock;
  /** Explicit dashboard cache TTL override (tests only; loadConfig never sets it, so production reads the stored dashboard.cache_ttl_ms). */
  dashboardCacheTtlMs?: number;
  /** ARCH46-33 external anchor destination + HMAC secret (server configuration only). */
  anchorExternal?: { url: string; secret: string };
}

const ADDR_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** "Workspace <pmis@example.ly>" or "pmis@example.ly". Returns null when it is not one of the two forms (no line breaks, no quotes). */
function parseFrom(v: string): { address: string; header: string } | null {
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
  const host = e(v.SMTP_HOST);
  const tls = v.SMTP_TLS ?? (v.SMTP_PORT === 465 ? 'tls' : 'starttls');
  const base = {
    host: host ?? '', port: v.SMTP_PORT ?? (tls === 'tls' ? 465 : 587), tls, rejectUnauthorized: v.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false',
    caFile: e(v.SMTP_CA_FILE), timeoutMs: v.SMTP_TIMEOUT_MS ?? 15_000, heloName: e(v.SMTP_HELO_NAME) ?? 'workspace.localdomain',
  } as const;
  if (!host) return { ...base, enabled: false, fromAddress: '', fromHeader: '' };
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
  return { ...base, enabled: true, user, pass, fromAddress: (from as { address: string }).address, fromHeader: (from as { header: string }).header };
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
  // ARC-06: keep parseMasterKeys(env) as the base ring; vault1 is added
  // beside it on seal unlock. No FILE_ENC_KEY (vault-only install) keeps an
  // empty ring until unlock, exactly as before.
  if (!v.FILE_ENC_KEY || v.FILE_ENC_KEY.trim() === '') return { activeId: '', keys: new Map() };
  try {
    return parseMasterKeys({ FILE_ENC_KEY: v.FILE_ENC_KEY, FILE_ENC_KEY_ID: v.FILE_ENC_KEY_ID, FILE_ENC_OLD_KEYS: v.FILE_ENC_OLD_KEYS });
  } catch (e) {
    throw new Error(`Invalid configuration:\n  FILE_ENC_KEY: ${e instanceof Error ? e.message : 'invalid'}`, { cause: e });
  }
}

function scanFrom(v: z.infer<typeof schema>): ScanConfig {
  const socket = v.CLAMD_SOCKET && v.CLAMD_SOCKET.trim() !== '' ? v.CLAMD_SOCKET.trim() : undefined;
  return {
    mode: v.MALWARE_SCAN ?? 'clamd',
    socket,
    host: v.CLAMD_HOST && v.CLAMD_HOST.trim() !== '' ? v.CLAMD_HOST.trim() : '127.0.0.1',
    port: v.CLAMD_PORT ?? 3310,
    timeoutMs: v.CLAMD_TIMEOUT_MS ?? 120_000,
    onFailure: v.SCAN_FAILURE ?? 'fail_closed',
  };
}
interface JiraConfig {
  baseUrl: string | null;
  email: string | null;
  token: string | null;
  projectKey: string | null;
}

function jiraFrom(_v: z.infer<typeof schema>): JiraConfig {
  // INT-14: no Jira environment configuration; the one Jira connection lives
  // in Settings (sealed) and is read through jiraOwnerConnection().
  return { baseUrl: null, email: null, token: null, projectKey: null };
}


/** Reads the settings from the environment only. Throws one readable error listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const resolved = { ...env };
  if (resolved.SHAM_CONTEXT_KEY === undefined || resolved.SHAM_CONTEXT_KEY === '') {
    const old = readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY', env);
    if (old !== undefined) resolved.SHAM_CONTEXT_KEY = old;
  }
  // Legacy deployment names for infrastructure values resolve to the
  // neutral names the schema declares; the neutral name wins when both set.
  const legacyNames: [string, string][] = [
    ['OCR_LANG_PATH', 'SHAM_OCR_LANG_PATH'],
    ['VENDOR_PUBLIC_KEY_PEM', 'SHAM_VENDOR_PUBLIC_KEY_PEM'],
    ['VENDOR_PUBLIC_KEY_PATH', 'SHAM_VENDOR_PUBLIC_KEY_PATH'],
    ['INTEGRITY_MANIFEST_STATUS_PATH', 'SHAM_INTEGRITY_MANIFEST_PATH'],
    ['CODE_ROOT', 'SHAM_CODE_ROOT'],
    ['INTEGRITY_PUBLIC_KEY_PATH', 'SHAM_INTEGRITY_PUBLIC_KEY'],
    ['INTEGRITY_MANIFEST_PATH', 'SHAM_INTEGRITY_MANIFEST'],
    ['UPDATE_DESCRIPTOR_PATH', 'SHAM_UPDATE_DESCRIPTOR'],
    ['EXCEL_SIGNING_KEY', 'SHAM_EXCEL_SIGNING_KEY'],
    ['EXCEL_SIGNING_OLD_KEYS', 'SHAM_EXCEL_SIGNING_OLD_KEYS'],
  ];
  for (const [neutral, legacy] of legacyNames) {
    if (resolved[neutral] === undefined || resolved[neutral] === '') {
      const old = readEnvWithFallback(neutral, legacy, env);
      if (old !== undefined) resolved[neutral] = old;
    }
  }
  const parsed = schema.safeParse(resolved);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(env)'}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const v = parsed.data;
  // Key separation is enforced, not just documented: production refuses to
  // start while integration secrets would derive from the TOTP key, and no
  // two purpose keys may hold the same material.
  const problems: string[] = [];
  if (v.NODE_ENV === 'production' && !(v.INTEGRATION_ENC_KEY && v.INTEGRATION_ENC_KEY.trim() !== '')) {
    problems.push('INTEGRATION_ENC_KEY is required in production (openssl rand -hex 32): integration secrets must not derive from TOTP_ENC_KEY');
  }
  const purposeKeys: [string, string | undefined][] = [
    ['TOTP_ENC_KEY', v.TOTP_ENC_KEY], ['INTEGRATION_ENC_KEY', v.INTEGRATION_ENC_KEY],
    ['FILE_ENC_KEY', v.FILE_ENC_KEY], ['LOG_HMAC_KEY', v.LOG_HMAC_KEY], ['SHAM_CONTEXT_KEY', v.SHAM_CONTEXT_KEY],
  ];
  for (let i = 0; i < purposeKeys.length; i++) {
    for (let j = i + 1; j < purposeKeys.length; j++) {
      const a = purposeKeys[i]![1]?.trim(), b = purposeKeys[j]![1]?.trim();
      if (a && b && a === b) problems.push(`${purposeKeys[i]![0]} and ${purposeKeys[j]![0]} must be different keys (one purpose, one key)`);
    }
  // ARC-21/RUN-01: parse the public trust bundle when configured. Missing,
  // empty, REPLACE, revoked or expired state is reported through health and
  // package verification; it is not a boot failure.
  let trustBundle: TrustBundle | null = null;
  if (v.TRUST_BUNDLE_PATH && v.TRUST_BUNDLE_PATH.trim() !== '') {
    try { trustBundle = parseTrustBundle(JSON.parse(readFileSync(v.TRUST_BUNDLE_PATH.trim(), 'utf8'))); }
    catch (e) { problems.push(`TRUST_BUNDLE_PATH is unreadable or invalid: ${(e as Error).message}`); }
  }
  if (problems.length === 0) {
    try {
      assertTrustBundleForBoot(trustBundle, { production: v.NODE_ENV === 'production', allowReplaceDev: v.NODE_ENV !== 'production' || v.ALLOW_REPLACE_TRUST_DEV === 'true' });
    } catch (e) { problems.push((e as Error).message); }
  }
  if (problems.length) throw new Error(`Invalid configuration:\n${problems.map((x) => `  ${x}`).join('\n')}`);
  const hostList = (raw: string | undefined): string[] =>
    (raw ?? '').split(',').map((s) => s.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean);
  const httpSecurity = (() => { try { return httpSecurityFromEnv({ CORS_ALLOWED_ORIGINS: v.CORS_ALLOWED_ORIGINS, PERMISSIONS_POLICY: v.PERMISSIONS_POLICY, CROSS_ORIGIN_OPENER_POLICY: v.CROSS_ORIGIN_OPENER_POLICY, CROSS_ORIGIN_EMBEDDER_POLICY: v.CROSS_ORIGIN_EMBEDDER_POLICY, CROSS_ORIGIN_RESOURCE_POLICY: v.CROSS_ORIGIN_RESOURCE_POLICY }); } catch (e) { throw new Error(`Invalid configuration:\n  ${e instanceof Error ? e.message : 'http security settings'}`, { cause: e }); } })();
  const appBaseUrl = (() => { const u = (v.APP_PUBLIC_URL ?? '').trim() || (v.APP_BASE_URL ?? '').trim() || (v.APP_URL ?? '').trim(); return u ? u.replace(/([^/])\/+$/, '$1') : undefined; })();
  // SEC27-08 guard facts: names only, never values. Weak/development secrets and debug switches
  // refuse a production start (a documented guard exception on the Settings screen covers a
  // stored setting at runtime; the bootstrap itself has no exception).
  const guardFacts = {
    weakSecrets: ([
      ['LOG_HMAC_KEY', v.LOG_HMAC_KEY], ['TOTP_ENC_KEY', v.TOTP_ENC_KEY],
      ['SHAM_CONTEXT_KEY', v.SHAM_CONTEXT_KEY], ['FILE_ENC_KEY', v.FILE_ENC_KEY],
    ] as [string, string][]).filter(([, value]) => secretIsWeak(value)).map(([name]) => name),
    debugSwitches: ['DEBUG', 'NODE_DEBUG'].filter((name) => (env[name] ?? '').trim() !== '')
      .concat((env.LOG_LEVEL ?? '').trim().toLowerCase() === 'debug' ? ['LOG_LEVEL=debug'] : []),
  };
  // SEC27-08: production refuses settings that silently weaken the browser protections.
  assertProductionGuard({ nodeEnv: v.NODE_ENV, cookieSecure: v.COOKIE_SECURE, appBaseUrl, httpSecurity, ...guardFacts });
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
    jira: jiraFrom(v),
    storage: storageFrom(v),
    fileEnc: fileEncFrom(v),
    scan: scanFrom(v),
    cspStateFile: v.CSP_STATE_FILE && v.CSP_STATE_FILE.trim() !== '' ? v.CSP_STATE_FILE.trim() : undefined,
    httpHeadersStateFile: v.HTTP_HEADERS_STATE_FILE && v.HTTP_HEADERS_STATE_FILE.trim() !== '' ? v.HTTP_HEADERS_STATE_FILE.trim() : undefined,
    mail: mailFrom(v),
    webPush: webPushFrom(v),
    mobilePush: { apnsPrivateKey: (v.APNS_PRIVATE_KEY ?? '').trim(), fcmServiceAccountJson: (v.FCM_SERVICE_ACCOUNT_JSON ?? '').trim() },
    appBaseUrl,
    httpSecurity,
    guardFacts,
    anchorDir: v.LOG_ANCHOR_DIR && v.LOG_ANCHOR_DIR.trim() !== '' ? v.LOG_ANCHOR_DIR.trim() : undefined,
    credentialsDirectory: v.CREDENTIALS_DIRECTORY && v.CREDENTIALS_DIRECTORY.trim() !== '' ? v.CREDENTIALS_DIRECTORY.trim() : undefined,
    mailHostAllowlist: hostList(v.MAIL_HOST_ALLOWLIST),
    trustAnchors: {
      vendorPublicKeyPem: v.VENDOR_PUBLIC_KEY_PEM,
      vendorPublicKeyPath: v.VENDOR_PUBLIC_KEY_PATH,
      integrityManifestStatusPath: v.INTEGRITY_MANIFEST_STATUS_PATH,
      codeRoot: v.CODE_ROOT,
      integrityPublicKeyPath: v.INTEGRITY_PUBLIC_KEY_PATH,
      integrityManifestPath: v.INTEGRITY_MANIFEST_PATH,
      updateDescriptorPath: v.UPDATE_DESCRIPTOR_PATH,
      opensslBin: v.OPENSSL_BIN,
      trustBundle,
      allowReplaceTrustDev: v.ALLOW_REPLACE_TRUST_DEV === 'true',
    },
    ocrLangPath: v.OCR_LANG_PATH && v.OCR_LANG_PATH.trim() !== '' ? v.OCR_LANG_PATH.trim() : undefined,
    excelSigningKey: v.EXCEL_SIGNING_KEY && v.EXCEL_SIGNING_KEY.trim() !== '' ? v.EXCEL_SIGNING_KEY.trim() : undefined,
    excelSigningOldKeys: (v.EXCEL_SIGNING_OLD_KEYS ?? '').split(',').map((k) => k.trim()).filter(Boolean),
    aiOperatorEnvLock: {
      restricted: (v.AI_ACTIONS_ENV_LOCK ?? '').trim().toLowerCase() === 'restricted',
      cost_cap_per_day: v.AI_ACTIONS_COST_CAP_PER_DAY ?? null,
      circuit_open: (v.AI_ACTIONS_CIRCUIT_BREAKER ?? '').trim().toLowerCase() === 'open',
    },
    anchorExternal: v.LOG_ANCHOR_EXTERNAL_URL?.trim() && v.LOG_ANCHOR_EXTERNAL_SECRET?.trim()
      ? { url: v.LOG_ANCHOR_EXTERNAL_URL.trim(), secret: v.LOG_ANCHOR_EXTERNAL_SECRET.trim() }
      : undefined,
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');

