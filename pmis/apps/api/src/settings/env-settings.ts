/**
 * Settings deep review item 13 (contract 0.15.3271): the catalogue of the settings the API reads from its environment only. The list is static code, one row per
 * name, so a new environment name is added here with its code. `set` is computed live from `process.env`; the value itself is never read into the answer.
 */
export interface EnvSettingDef {
  name: string;
  group: 'core' | 'database' | 'security' | 'storage' | 'scan' | 'push' | 'mail' | 'links' | 'logs' | 'imports' | 'pdf' | 'dashboard' | 'setup';
  /** The server refuses to start without it. */
  required: boolean;
  /** A secret (key, password or connection string). Only `set` is ever reported, for every row, secret or not. */
  secret: boolean;
}

export const ENV_SETTINGS: readonly EnvSettingDef[] = [
  // core: how the server itself runs
  { name: 'NODE_ENV', group: 'core', required: false, secret: false },
  { name: 'PORT', group: 'core', required: false, secret: false },
  { name: 'HOST', group: 'core', required: false, secret: false },
  { name: 'COOKIE_SECURE', group: 'core', required: false, secret: false },
  { name: 'JOBS_ENABLED', group: 'core', required: false, secret: false },
  // database
  { name: 'DATABASE_URL', group: 'database', required: true, secret: true },
  { name: 'DB_POOL_SIZE', group: 'database', required: false, secret: false },
  // security: signing and encryption keys
  { name: 'LOG_HMAC_KEY', group: 'security', required: true, secret: true },
  { name: 'TOTP_ENC_KEY', group: 'security', required: true, secret: true },
  { name: 'PMIS_CONTEXT_KEY', group: 'security', required: true, secret: true },
  { name: 'FILE_ENC_KEY', group: 'security', required: true, secret: true },
  { name: 'FILE_ENC_KEY_ID', group: 'security', required: false, secret: false },
  { name: 'FILE_ENC_OLD_KEYS', group: 'security', required: false, secret: true },
  // storage: document files (S3-compatible, or local disk)
  { name: 'S3_ENDPOINT', group: 'storage', required: false, secret: false },
  { name: 'S3_BUCKET', group: 'storage', required: false, secret: false },
  { name: 'S3_ACCESS_KEY', group: 'storage', required: false, secret: true },
  { name: 'S3_SECRET_KEY', group: 'storage', required: false, secret: true },
  { name: 'S3_REGION', group: 'storage', required: false, secret: false },
  { name: 'STORAGE_DIR', group: 'storage', required: false, secret: false },
  // scan: the virus scan of uploads
  { name: 'MALWARE_SCAN', group: 'scan', required: false, secret: false },
  { name: 'CLAMD_SOCKET', group: 'scan', required: false, secret: false },
  { name: 'CLAMD_HOST', group: 'scan', required: false, secret: false },
  { name: 'CLAMD_PORT', group: 'scan', required: false, secret: false },
  { name: 'CLAMD_TIMEOUT_MS', group: 'scan', required: false, secret: false },
  { name: 'SCAN_FAILURE', group: 'scan', required: false, secret: false },
  // push: Web Push (VAPID)
  { name: 'VAPID_PUBLIC_KEY', group: 'push', required: false, secret: false },
  { name: 'VAPID_PRIVATE_KEY', group: 'push', required: false, secret: true },
  { name: 'VAPID_SUBJECT', group: 'push', required: false, secret: false },
  // mail: outbound SMTP
  { name: 'SMTP_HOST', group: 'mail', required: false, secret: false },
  { name: 'SMTP_PORT', group: 'mail', required: false, secret: false },
  { name: 'SMTP_USER', group: 'mail', required: false, secret: false },
  { name: 'SMTP_PASS', group: 'mail', required: false, secret: true },
  { name: 'SMTP_FROM', group: 'mail', required: false, secret: false },
  { name: 'SMTP_TLS', group: 'mail', required: false, secret: false },
  { name: 'SMTP_TLS_REJECT_UNAUTHORIZED', group: 'mail', required: false, secret: false },
  { name: 'SMTP_CA_FILE', group: 'mail', required: false, secret: false },
  { name: 'SMTP_ALLOW_PLAIN_AUTH', group: 'mail', required: false, secret: false },
  { name: 'SMTP_TIMEOUT_MS', group: 'mail', required: false, secret: false },
  { name: 'SMTP_HELO_NAME', group: 'mail', required: false, secret: false },
  // links: the base of the links in mails
  { name: 'APP_BASE_URL', group: 'links', required: false, secret: false },
  { name: 'APP_URL', group: 'links', required: false, secret: false },
  // logs: the external anchor files of the integrity check
  { name: 'LOG_ANCHOR_DIR', group: 'logs', required: false, secret: false },
  // imports: ceilings of the template uploads
  { name: 'PMIS_IMPORT_MAX_ROWS', group: 'imports', required: false, secret: false },
  { name: 'PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES', group: 'imports', required: false, secret: false },
  // pdf: the Chromium that prints the PDF forms
  { name: 'PDF_CHROMIUM_PATH', group: 'pdf', required: false, secret: false },
  { name: 'PDF_CHROMIUM_NO_SANDBOX', group: 'pdf', required: false, secret: false },
  // dashboard: the KPI cache
  { name: 'DASHBOARD_CACHE_TTL_MS', group: 'dashboard', required: false, secret: false },
  // setup: the one-off set-up CLI (creates the first System Admin)
  { name: 'PMIS_EMAIL', group: 'setup', required: false, secret: false },
  { name: 'PMIS_EMPLOYEE_ID', group: 'setup', required: false, secret: false },
  { name: 'PMIS_PHONE', group: 'setup', required: false, secret: false },
];

export interface EnvSettingView extends EnvSettingDef {
  set: boolean;
}

/** The catalogue with the live set/unset state. `set` is a non-empty value in the environment; the value is never returned. */
export function envSettingsList(env: NodeJS.ProcessEnv = process.env): EnvSettingView[] {
  return ENV_SETTINGS.map((d) => ({ ...d, set: (env[d.name] ?? '').trim() !== '' }));
}
