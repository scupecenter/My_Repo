/**
 * Storage connectors under the central framework (package 27: S3 / MinIO,
 * migration 12732). Pure helpers shared by the framework test probe, the
 * native client, the document store and data-reset: configuration parsing,
 * the sealed-secret envelope shape, the configuration fingerprint the smoke
 * gate proves, the freshness rule every use door enforces, field mapping
 * (custom fields included) and the conflict policy for inbound sync.
 *
 * No secret value is ever returned by these helpers except the parsed
 * credential object handed to the signing client inside the process.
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

/** Parse + validate the framework config of an s3_storage connection. */
export function parseS3Config(cfg: Json | null | undefined): { config: S3ConnectorConfig } | { error: string } {
  const c = cfg ?? {};
  const endpoint = str(c.base_url).replace(/\/+$/, '');
  const bucket = str(c.bucket);
  const region = str(c.region) || 'us-east-1';
  if (!/^https:\/\/[^/\s]+/.test(endpoint)) return { error: 'An https endpoint (base URL) is required.' };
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
  return createHash('sha256').update(JSON.stringify(cfg ?? {})).digest('hex');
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

/* ------------------------------------------------------ package 50/59 */

export const STORAGE_TEMPLATE_KEYS = [
  's3_storage', 'azure_blob', 'gcs_storage', 'webdav_storage', 'ftp_storage',
] as const;
export type StorageTemplateKey = (typeof STORAGE_TEMPLATE_KEYS)[number];

export interface GenericStorageConfig {
  templateKey: StorageTemplateKey;
  bucketLabel: string;
  prefix: string;
  conflictPolicy: ConflictPolicy;
  inboundEnabled: boolean;
  documentStore: boolean;
  raw: Json;
}

const policyOf = (c: Json): ConflictPolicy => {
  const raw = str(c.conflict_policy);
  return raw === 'external_wins' || raw === 'local_wins' ? raw : 'manual';
};
const prefixOf = (c: Json): string => str(c.prefix).replace(/^\/+|\/+$/g, '');

/** Parse + validate any storage connector config (packages 27/50/59). */
export function parseStorageConfig(
  cfg: Json | null | undefined,
): { config: GenericStorageConfig } | { error: string } {
  const c = cfg ?? {};
  const templateKey = str(c.template_key) as StorageTemplateKey;
  if (!STORAGE_TEMPLATE_KEYS.includes(templateKey)) {
    return { error: 'This connection is not a storage connection.' };
  }
  const base = {
    templateKey, prefix: prefixOf(c), conflictPolicy: policyOf(c),
    inboundEnabled: c.inbound_enabled === true,
    documentStore: c.document_store !== false, raw: c,
  };
  if (templateKey === 's3_storage') {
    const parsed = parseS3Config(c);
    return 'error' in parsed ? parsed : { config: { ...base, bucketLabel: parsed.config.bucket } };
  }
  if (templateKey === 'azure_blob') {
    if (!/^https:\/\/[^/\s]+/.test(str(c.base_url))) return { error: 'An https endpoint (base URL) is required.' };
    if (!/^[a-z0-9]{3,24}$/.test(str(c.account))) return { error: 'A valid storage account name is required.' };
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(str(c.container))) return { error: 'A valid container name is required.' };
    return { config: { ...base, bucketLabel: str(c.container) } };
  }
  if (templateKey === 'gcs_storage') {
    if (!/^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/.test(str(c.bucket))) return { error: 'A valid bucket name is required.' };
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(str(c.project))) return { error: 'A valid project id is required.' };
    return { config: { ...base, bucketLabel: str(c.bucket) } };
  }
  if (templateKey === 'webdav_storage') {
    if (!/^https:\/\/[^/\s]+/.test(str(c.base_url))) return { error: 'An https endpoint (base URL) is required.' };
    return { config: { ...base, bucketLabel: str(c.root_path) || '/' } };
  }
  // ftp_storage (package 59): FTPS explicit TLS only, host + port + root.
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(str(c.host))) return { error: 'A valid FTP host is required.' };
  return { config: { ...base, bucketLabel: str(c.root_path) || '/' } };
}

/** Sealed-secret parsers per storage template (one JSON envelope each). */
export function parseStorageSecret(
  templateKey: StorageTemplateKey, plaintext: string | null | undefined,
): Record<string, string> | null {
  if (!plaintext) return null;
  let o: Json;
  try { o = JSON.parse(plaintext) as Json; } catch { return null; }
  const need = (fields: string[]): Record<string, string> | null => {
    const out: Record<string, string> = {};
    for (const f of fields) {
      const v = str(o[f]);
      if (!v) return null;
      out[f] = v;
    }
    return out;
  };
  switch (templateKey) {
    case 's3_storage': return need(['access_key_id', 'secret_access_key']);
    case 'azure_blob': return need(['account_key']);
    case 'gcs_storage': return need(['client_email', 'private_key']);
    case 'webdav_storage': return need(['username', 'password']);
    case 'ftp_storage': return need(['username', 'password']);
    default: return null;
  }
}
