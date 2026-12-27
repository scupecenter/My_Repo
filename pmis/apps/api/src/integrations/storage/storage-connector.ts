/**
 * Storage connectors under the central framework (package 27: S3 / MinIO,
 * migration 12732; package 50: Azure Blob / Google Cloud Storage / WebDAV;
 * package 59: FTP / SFTP). Pure helpers shared by the framework test probe,
 * the native clients, the document store and data-reset: configuration
 * parsing, the sealed-secret envelope shape, the configuration fingerprint
 * the smoke gate proves, the freshness rule every use door enforces, field
 * mapping (custom fields included) and the conflict policy for inbound sync.
 *
 * No secret value is ever returned by these helpers except the parsed
 * credential object handed to the driver client inside the process. Every
 * setting comes from Settings -> Integrations and the sealed vault secret;
 * no driver reads an environment variable.
 */
import { createHash } from 'node:crypto';

export type StorageVariant = 'aws-s3' | 'minio' | 's3-compatible';
export type ConflictPolicy = 'manual' | 'external_wins' | 'local_wins';

export interface S3ConnectorConfig {
  /** https endpoint (base_url in the framework config). Public address only. */
  endpoint: string;
  bucket: string;
  region: string;
  variant: StorageVariant;
  /** Key prefix inside the bucket; '' means the bucket root. */
  prefix: string;
  pathStyle: boolean;
  conflictPolicy: ConflictPolicy;
  /** Inbound sync may create/update local mirror rows when true. */
  inboundEnabled: boolean;
  /** Document storage reads/writes through this connection when true. */
  documentStore: boolean;
}

export interface S3Credential {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

type Json = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** An https origin only: drivers sign origin + path themselves, so a path,
 * query or embedded credential in the configured endpoint would silently
 * change the signed resource. Refuse it instead of dropping it. */
function isOriginOnly(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.username && !u.password
      && (u.pathname === '/' || u.pathname === '') && !u.search && !u.hash;
  } catch {
    return false;
  }
}

/** Parse + validate the framework config of an s3_storage connection. */
export function parseS3Config(cfg: Json | null | undefined): { config: S3ConnectorConfig } | { error: string } {
  const c = cfg ?? {};
  const endpoint = str(c.base_url).replace(/\/+$/, '');
  const bucket = str(c.bucket);
  const region = str(c.region) || 'us-east-1';
  if (!/^https:\/\/[^/\s]+/.test(endpoint)) return { error: 'An https endpoint (base URL) is required.' };
  if (!isOriginOnly(endpoint)) {
    return { error: 'The endpoint must be an https origin only (no path, query or credentials in the URL).' };
  }
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) return { error: 'A valid bucket name is required.' };
  if (!/^[a-z0-9-]{2,32}$/.test(region)) return { error: 'A valid region is required.' };
  const variantRaw = str(c.variant);
  const variant: StorageVariant = variantRaw === 'minio' || variantRaw === 's3-compatible' ? variantRaw : 'aws-s3';
  const prefix = str(c.prefix).replace(/^\/+|\/+$/g, '');
  if (prefix && !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(prefix)) return { error: 'The key prefix is not valid.' };
  const policyRaw = str(c.conflict_policy);
  const conflictPolicy: ConflictPolicy =
    policyRaw === 'external_wins' || policyRaw === 'local_wins' ? policyRaw : 'manual';
  return {
    config: {
      endpoint, bucket, region, variant, prefix, conflictPolicy,
      // MinIO and most S3-compatible servers need path-style addressing.
      pathStyle: c.path_style !== false && variant !== 'aws-s3' ? true : c.path_style === true,
      inboundEnabled: c.inbound_enabled === true,
      documentStore: c.document_store !== false,
    },
  };
}

/**
 * The sealed secret is one vault envelope holding a JSON credential
 * ({access_key_id, secret_access_key, session_token?}), the same packing the
 * Teams webhook secret uses, so the framework keeps one secret per connection.
 */
export function parseS3Secret(plaintext: string | null | undefined): S3Credential | null {
  if (!plaintext) return null;
  try {
    const o = JSON.parse(plaintext) as Json;
    const accessKeyId = str(o.access_key_id);
    const secretAccessKey = str(o.secret_access_key);
    if (!accessKeyId || !secretAccessKey) return null;
    const sessionToken = str(o.session_token);
    return { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
  } catch {
    return null;
  }
}

/** Canonical JSON (sorted keys) so the fingerprint is order-independent. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as Json).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Json)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/**
 * Configuration fingerprint: SHA-256 of the canonical framework config.
 * The smoke gate records it; every save/enable/use door compares the stored
 * fingerprint with the live config, so any edit after a pass re-arms the gate.
 */
export function configFingerprint(cfg: Json | null | undefined): string {
  return createHash('sha256').update(canonicalJson(cfg ?? {})).digest('hex');
}

/** How long a passed smoke test stays fresh for the use doors (hours). */
export const SMOKE_FRESH_HOURS = 24;

export interface GateState {
  enabled: boolean;
  smokeStatus: string | null;
  smokeAt: string | null;
  smokeConfigHash: string | null;
  config: Json | null;
}

/**
 * The use-door verdict: a storage connection may serve traffic only when it
 * is enabled, the smoke gate passed on this exact configuration fingerprint,
 * and that pass is still fresh. Anything else is refused with the reason.
 */
export function storageGateVerdict(state: GateState, now = new Date()): { ok: true } | { ok: false; reason: string } {
  if (!state.enabled) return { ok: false, reason: 'The storage connection is disabled.' };
  if (state.smokeStatus !== 'passed') {
    return { ok: false, reason: 'Run Test Connection and pass the smoke gate before using this storage connection.' };
  }
  if (!state.smokeConfigHash || state.smokeConfigHash !== configFingerprint(state.config)) {
    return { ok: false, reason: 'The configuration changed after the smoke test passed; run Test Connection again.' };
  }
  const at = state.smokeAt ? Date.parse(state.smokeAt) : Number.NaN;
  if (!Number.isFinite(at) || now.getTime() - at > SMOKE_FRESH_HOURS * 3_600_000) {
    return { ok: false, reason: 'The last successful Test Connection is stale; run it again.' };
  }
  return { ok: true };
}

export interface FieldMapEntry { source: string; target: string; required?: boolean }

/**
 * Apply the saved field map to one inbound object record. Every mapped
 * source (native metadata and custom x-amz-meta-* fields alike) lands on its
 * target; unmapped sources are reported, never silently dropped, and a
 * missing required source rejects the record. Prototype-chain names are
 * refused on both sides.
 */
export function applyFieldMap(
  fieldMap: FieldMapEntry[],
  record: Record<string, unknown>,
): { values: Record<string, unknown>; unmapped: string[] } | { error: string } {
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  const sources = new Set<string>();
  const targets = new Set<string>();
  for (const e of fieldMap) {
    if (forbidden.has(e.source) || forbidden.has(e.target)) return { error: 'The field map uses a forbidden field name.' };
    if (sources.has(e.source) || targets.has(e.target)) return { error: 'The field map has a duplicate source or target.' };
    sources.add(e.source); targets.add(e.target);
  }
  const entries = new Map<string, unknown>();
  for (const e of fieldMap) {
    const v = record[e.source];
    if (v === undefined || v === null || v === '') {
      if (e.required) return { error: `Required source field is missing: ${e.source}` };
      continue;
    }
    entries.set(e.target, v);
  }
  const unmapped = Object.keys(record).filter((k) => !sources.has(k));
  return { values: Object.fromEntries(entries), unmapped };
}

/**
 * Conflict verdict for one inbound object against its local mirror row.
 * manual (default): a changed etag is a conflict for the admin, never an
 * overwrite; external_wins: the bucket wins; local_wins: the mirror wins
 * and the inbound change is recorded as skipped.
 */
export function conflictVerdict(
  policy: ConflictPolicy,
  local: { etag: string | null } | null,
  incomingEtag: string | null,
): 'create' | 'unchanged' | 'update' | 'conflict' | 'skip' {
  if (!local) return 'create';
  if (local.etag && incomingEtag && local.etag === incomingEtag) return 'unchanged';
  if (policy === 'external_wins') return 'update';
  if (policy === 'local_wins') return 'skip';
  return 'conflict';
}

/** Quarantine key for data-reset inside the bucket (never a storage key). */
export function quarantineKey(stamp: string, key: string): string {
  return `.pre-reset-${stamp}/${key}`;
}

export function quarantineStamp(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
}

/** A storage key is safe to address in the bucket (no traversal, no absolute). */
export function isSafeObjectKey(key: string): boolean {
  return key.length > 0 && key.length <= 1024 && !key.startsWith('/') && !key.includes('//')
    && !key.split('/').some((c) => c === '' || c === '.' || c === '..')
    && !/[\u0000-\u001f\u007f]/.test(key);
}

/* ------------------------------------------------------------------ */
/* Packages 50 + 59: Azure Blob, Google Cloud Storage, WebDAV, FTP,    */
/* SFTP under the same framework, gate, mirror and delivery log.       */
/* ------------------------------------------------------------------ */

export type StorageDriver = 's3' | 'azure' | 'gcs' | 'webdav' | 'ftp' | 'sftp';

/** Template key -> driver. One catalogue entry per driver, OFF by default. */
export const STORAGE_TEMPLATES: Record<string, StorageDriver> = {
  s3_storage: 's3',
  azure_blob_storage: 'azure',
  gcs_storage: 'gcs',
  webdav_storage: 'webdav',
  ftp_storage: 'ftp',
  sftp_storage: 'sftp',
};

export function storageDriverForTemplate(templateKey: unknown): StorageDriver | null {
  return typeof templateKey === 'string' ? (STORAGE_TEMPLATES[templateKey] ?? null) : null;
}

export function isStorageTemplate(templateKey: unknown): boolean {
  return storageDriverForTemplate(templateKey) !== null;
}

/** Fields every storage connection shares, whatever the driver. */
export interface StorageCommonConfig {
  driver: StorageDriver;
  templateKey: string;
  /** Bucket / container / collection / base-path label (never a secret). */
  container: string;
  prefix: string;
  conflictPolicy: ConflictPolicy;
  inboundEnabled: boolean;
  documentStore: boolean;
}

export interface AzureConnectorConfig extends StorageCommonConfig {
  driver: 'azure';
  endpoint: string;
  accountName: string;
}

export interface GcsConnectorConfig extends StorageCommonConfig {
  driver: 'gcs';
  endpoint: string;
  bucket: string;
  projectId: string;
}

export interface WebDavConnectorConfig extends StorageCommonConfig {
  driver: 'webdav';
  /** https collection URL objects live under. */
  baseUrl: string;
}

export type FtpTlsMode = 'explicit' | 'implicit';

export interface FtpConnectorConfig extends StorageCommonConfig {
  driver: 'ftp';
  host: string;
  port: number;
  username: string;
  basePath: string;
  tlsMode: FtpTlsMode;
}

export interface SftpConnectorConfig extends StorageCommonConfig {
  driver: 'sftp';
  host: string;
  port: number;
  username: string;
  basePath: string;
  /** Pinned SHA256 host-key fingerprint (base64 or hex); required. */
  hostKeyFingerprint: string;
}

export type AnyStorageConfig =
  | (StorageCommonConfig & { driver: 's3'; s3: S3ConnectorConfig })
  | AzureConnectorConfig | GcsConnectorConfig | WebDavConnectorConfig
  | FtpConnectorConfig | SftpConnectorConfig;

export interface AzureCredential { accountKey?: string; sasToken?: string }
export interface GcsCredential { clientEmail: string; privateKey: string; tokenUri: string }
export interface WebDavCredential { username?: string; password?: string; bearerToken?: string }
export interface FtpCredential { password: string }
export interface SftpCredential { password?: string; privateKey?: string; passphrase?: string }
export type AnyStorageCredential =
  | S3Credential | AzureCredential | GcsCredential | WebDavCredential
  | FtpCredential | SftpCredential;

function commonConfig(driver: StorageDriver, templateKey: string, container: string,
  c: Json): { config: StorageCommonConfig } | { error: string } {
  const prefix = str(c.prefix).replace(/^\/+|\/+$/g, '');
  if (prefix && !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(prefix)) {
    return { error: 'The key prefix is not valid.' };
  }
  const policyRaw = str(c.conflict_policy);
  return {
    config: {
      driver, templateKey, container, prefix,
      conflictPolicy: policyRaw === 'external_wins' || policyRaw === 'local_wins'
        ? policyRaw : 'manual',
      inboundEnabled: c.inbound_enabled === true,
      documentStore: c.document_store !== false,
    },
  };
}

const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

function parseHost(c: Json): string | null {
  const host = str(c.host).replace(/\.$/, '');
  if (!host || host.includes('/') || host.includes('@') || /[\s\u0000-\u001f]/.test(host)) return null;
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost')
    || lower.endsWith('.local') || lower.endsWith('.internal')) return null;
  return HOST_RE.test(host) || /^[0-9a-fA-F:]+$/.test(host) ? host : null;
}

function parsePort(c: Json, fallback: number): number | null {
  if (c.port === undefined || c.port === null || c.port === '') return fallback;
  const n = typeof c.port === 'number' ? c.port : Number(str(c.port));
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

function parseBasePath(c: Json): string | null {
  const raw = str(c.base_path).replace(/\/+$/, '');
  if (!raw) return '';
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  if (path.length > 512 || /[\u0000-\u001f\\]/.test(path)
    || path.split('/').some((seg) => seg === '.' || seg === '..')) return null;
  return path;
}

function parseUsername(c: Json): string | null {
  const username = str(c.username);
  return username && username.length <= 256 && !/[\s\u0000-\u001f]/.test(username)
    ? username : null;
}

/** Parse + validate the framework config of any storage connection. */
export function parseStorageConfig(
  cfg: Json | null | undefined,
): { config: AnyStorageConfig } | { error: string } {
  const c = cfg ?? {};
  const templateKey = str(c.template_key);
  const driver = storageDriverForTemplate(templateKey);
  if (!driver) return { error: 'This connection is not a storage connection.' };
  if (driver === 's3') {
    const parsed = parseS3Config(c);
    if ('error' in parsed) return parsed;
    const common = commonConfig(driver, templateKey, parsed.config.bucket, c);
    if ('error' in common) return common;
    return { config: { ...common.config, driver: 's3', s3: parsed.config } };
  }
  if (driver === 'azure') {
    const accountName = str(c.account_name).toLowerCase();
    if (!/^[a-z0-9]{3,24}$/.test(accountName)) {
      return { error: 'A valid Azure storage account name is required.' };
    }
    const container = str(c.container).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(container) || container.includes('--')) {
      return { error: 'A valid Azure container name is required.' };
    }
    const endpoint = (str(c.base_url) || `https://${accountName}.blob.core.windows.net`)
      .replace(/\/+$/, '');
    if (!/^https:\/\/[^/\s]+/.test(endpoint) || !isOriginOnly(endpoint)) {
      return { error: 'An https endpoint origin (base URL, no path) is required.' };
    }
    const common = commonConfig(driver, templateKey, container, c);
    if ('error' in common) return common;
    return { config: { ...common.config, driver, endpoint, accountName } };
  }
  if (driver === 'gcs') {
    const bucket = str(c.bucket);
    if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) {
      return { error: 'A valid Google Cloud Storage bucket name is required.' };
    }
    const endpoint = (str(c.base_url) || 'https://storage.googleapis.com').replace(/\/+$/, '');
    if (!/^https:\/\/[^/\s]+/.test(endpoint) || !isOriginOnly(endpoint)) {
      return { error: 'An https endpoint origin (base URL, no path) is required.' };
    }
    const projectId = str(c.project_id);
    if (projectId && !/^[a-z][a-z0-9-]{4,62}$/.test(projectId)) {
      return { error: 'The Google Cloud project id is not valid.' };
    }
    const common = commonConfig(driver, templateKey, bucket, c);
    if ('error' in common) return common;
    return { config: { ...common.config, driver, endpoint, bucket, projectId } };
  }
  if (driver === 'webdav') {
    const baseUrl = str(c.base_url).replace(/\/+$/, '');
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(baseUrl);
    } catch {
      return { error: 'An https WebDAV collection URL (base URL) is required.' };
    }
    if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password
      || parsedUrl.search || parsedUrl.hash) {
      return { error: 'The WebDAV base URL must be a plain https collection URL.' };
    }
    const common = commonConfig(driver, templateKey, parsedUrl.pathname || '/', c);
    if ('error' in common) return common;
    return { config: { ...common.config, driver, baseUrl } };
  }
  const host = parseHost(c);
  if (!host) return { error: 'A public host name is required.' };
  const username = parseUsername(c);
  if (!username) return { error: 'A username is required.' };
  const basePath = parseBasePath(c);
  if (basePath === null) return { error: 'The base path is not valid.' };
  if (driver === 'ftp') {
    const tlsRaw = str(c.ftp_tls);
    if (tlsRaw === 'none') {
      return {
        error: 'Plain FTP sends the sealed password unencrypted and is not '
          + 'allowed; choose explicit or implicit FTPS.',
      };
    }
    const tlsMode: FtpTlsMode = tlsRaw === 'implicit' ? tlsRaw : 'explicit';
    const port = parsePort(c, tlsMode === 'implicit' ? 990 : 21);
    if (port === null) return { error: 'A valid port is required.' };
    const common = commonConfig(driver, templateKey, basePath || '/', c);
    if ('error' in common) return common;
    return { config: { ...common.config, driver, host, port, username, basePath, tlsMode } };
  }
  const port = parsePort(c, 22);
  if (port === null) return { error: 'A valid port is required.' };
  const hostKeyFingerprint = str(c.host_key_fingerprint).replace(/^SHA256:/i, '');
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(hostKeyFingerprint)
    && !/^[0-9a-fA-F]{64}$/.test(hostKeyFingerprint)
    && !/^([0-9a-fA-F]{2}:){31}[0-9a-fA-F]{2}$/.test(hostKeyFingerprint)) {
    return {
      error: 'The pinned SSH host-key fingerprint (SHA256) is required; '
        + 'read it from the server console (ssh-keygen -lf) and paste it here.',
    };
  }
  const common = commonConfig(driver, templateKey, basePath || '/', c);
  if ('error' in common) return common;
  return {
    config: { ...common.config, driver, host, port, username, basePath, hostKeyFingerprint },
  };
}

function secretJson(plaintext: string | null | undefined): Json | null {
  if (!plaintext) return null;
  try {
    const o = JSON.parse(plaintext) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Json) : null;
  } catch {
    return null;
  }
}

/**
 * Parse the sealed secret envelope of a storage connection. One JSON
 * credential per driver, sealed in the vault and never displayed:
 * azure {account_key} or {sas_token}; gcs the service-account fields
 * {client_email, private_key, token_uri?}; webdav {username, password} or
 * {bearer_token}; ftp {password}; sftp {password} or
 * {private_key, passphrase?}.
 */
export function parseStorageSecret(
  driver: StorageDriver, plaintext: string | null | undefined,
): AnyStorageCredential | null {
  if (driver === 's3') return parseS3Secret(plaintext);
  const o = secretJson(plaintext);
  if (!o) return null;
  if (driver === 'azure') {
    const accountKey = str(o.account_key);
    const sasToken = str(o.sas_token).replace(/^\?/, '');
    if (accountKey) {
      return /^[A-Za-z0-9+/]{40,}={0,2}$/.test(accountKey) ? { accountKey } : null;
    }
    return sasToken && sasToken.includes('sig=') && !/[\s]/.test(sasToken)
      ? { sasToken } : null;
  }
  if (driver === 'gcs') {
    const clientEmail = str(o.client_email);
    const privateKey = typeof o.private_key === 'string' ? o.private_key : '';
    const tokenUri = str(o.token_uri) || 'https://oauth2.googleapis.com/token';
    if (!/^[^@\s]+@[^@\s]+$/.test(clientEmail)
      || !privateKey.includes('BEGIN PRIVATE KEY')
      || !/^https:\/\/[^/\s]+/.test(tokenUri)) return null;
    return { clientEmail, privateKey, tokenUri };
  }
  if (driver === 'webdav') {
    const bearerToken = str(o.bearer_token);
    if (bearerToken) return /[\s\u0000-\u001f]/.test(bearerToken) ? null : { bearerToken };
    const username = str(o.username);
    const password = typeof o.password === 'string' ? o.password : '';
    if (!username || !password || /[\u0000-\u001f]/.test(username)) return null;
    return { username, password };
  }
  if (driver === 'ftp') {
    const password = typeof o.password === 'string' ? o.password : '';
    return password && !/[\r\n]/.test(password) ? { password } : null;
  }
  const password = typeof o.password === 'string' ? o.password : '';
  const privateKey = typeof o.private_key === 'string' ? o.private_key : '';
  const passphrase = typeof o.passphrase === 'string' ? o.passphrase : '';
  if (privateKey) {
    if (!privateKey.includes('PRIVATE KEY')) return null;
    return { privateKey, ...(passphrase ? { passphrase } : {}) };
  }
  return password && !/[\r\n]/.test(password) ? { password } : null;
}

/** Plain-language sealed-secret hint per driver (names only, no values). */
export const STORAGE_SECRET_HINTS: Record<StorageDriver, string> = {
  s3: '{"access_key_id":"...","secret_access_key":"..."}',
  azure: '{"account_key":"..."} or {"sas_token":"sv=...&sig=..."}',
  gcs: '{"client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}',
  webdav: '{"username":"...","password":"..."} or {"bearer_token":"..."}',
  ftp: '{"password":"..."}',
  sftp: '{"password":"..."} or {"private_key":"-----BEGIN OPENSSH PRIVATE KEY-----..."}',
};
