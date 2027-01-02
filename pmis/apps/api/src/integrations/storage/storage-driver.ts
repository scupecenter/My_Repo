/**
 * Shared storage-driver contract (packages 50 + 59, on the package-27
 * framework): one client interface for S3/MinIO, Azure Blob, Google Cloud
 * Storage, WebDAV, FTP and SFTP, one error shape, one retry/backoff rule and
 * one pinned-https transport for the HTTP drivers. Every driver is native
 * (signed REST over pinned https, FTP over net/tls, SSH/SFTP over net with
 * node:crypto): no provider SDK, no environment credential, and an error
 * never carries a secret, a signature, an authorization header or a body.
 */
import { requestPinnedHttpsBody, resolveWebhookUrl, retryAfterOf } from '../pinned-https';
import { isSafeObjectKey, type StorageDriver } from './storage-connector';

export interface StorageObjectSummary {
  key: string;
  etag: string | null;
  size: number;
  lastModified: string | null;
  storageClass: string | null;
}

export interface StorageHeadResult {
  etag: string | null;
  size: number;
  contentType: string | null;
  lastModified: string | null;
  metadata: Record<string, string>;
}

/** The operations every storage driver proves (Test Connection included). */
export interface StorageClient {
  readonly driver: StorageDriver;
  /** Bucket / container / collection / base path label (never a secret). */
  readonly container: string;
  test(): Promise<{ container: string; detail: string }>;
  listAll(prefix?: string): Promise<StorageObjectSummary[]>;
  put(key: string, body: Buffer, contentType?: string,
    metadata?: Record<string, string>): Promise<{ etag: string | null }>;
  get(key: string, maxBytes?: number): Promise<{ body: Buffer; etag: string | null }>;
  head(key: string): Promise<StorageHeadResult | null>;
  remove(key: string): Promise<void>;
  copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }>;
}

export class StorageError extends Error {
  readonly status: number | null;
  readonly code: string;
  readonly retryable: boolean;
  readonly driver: StorageDriver;
  /** Bounded Retry-After from the provider, when it sent one. */
  retryAfterMs?: number;
  constructor(driver: StorageDriver, status: number | null, code: string,
    message: string, retryable: boolean) {
    super(message);
    this.name = 'StorageError';
    this.driver = driver;
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export type HttpTransport = (url: string, init: {
  method: string; headers: Record<string, string>; body?: Buffer; timeoutMs: number;
}) => Promise<{ status: number; body: Buffer; headers: Record<string, string> }>;

export type Sleep = (ms: number) => Promise<void>;
export const defaultSleep: Sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

export const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
export const MAX_ATTEMPTS = 4;

export function backoffMs(attempt: number): number {
  return Math.min(8000, 250 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
}

/**
 * Retry/backoff for one driver operation: transient statuses and network
 * failures retry with exponential backoff + jitter (Retry-After honoured,
 * bounded); auth/validation failures never retry. Writes are idempotent by
 * key + content checksum, so a retry converges to one object.
 */
export async function withRetry<T>(
  driver: StorageDriver,
  sleep: Sleep,
  fn: (attempt: number) => Promise<T>,
): Promise<T> {
  let last: StorageError | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      const err = e instanceof StorageError ? e
        : new StorageError(driver, null, 'Unreachable',
          'The storage endpoint could not be reached (DNS, TLS or timeout).', true);
      last = err;
      if (!err.retryable || attempt === MAX_ATTEMPTS) throw err;
      await sleep(err.retryAfterMs ?? backoffMs(attempt));
    }
  }
  throw last ?? new StorageError(driver, null, 'Unreachable',
    'The storage endpoint could not be reached.', true);
}

/** Sleep honouring a bounded Retry-After, else the backoff curve. */
export function retryDelayMs(headers: Record<string, string>, attempt: number): number {
  const retryAfter = retryAfterOf(headers);
  return retryAfter !== undefined ? Math.min(retryAfter, 30) * 1000 : backoffMs(attempt);
}

/**
 * One HTTP request through the pinned-https transport (resolve once, every
 * address validated public, connect only to those addresses, redirects never
 * followed) or through the injected mock transport in tests.
 */
export async function httpRequest(
  driver: StorageDriver,
  transport: HttpTransport | undefined,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: Buffer;
    timeoutMs?: number; maxResponseBytes?: number },
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  const body = init.body ?? Buffer.alloc(0);
  if (transport) {
    return transport(url, {
      method: init.method, headers: init.headers, body,
      timeoutMs: init.timeoutMs ?? 30_000,
    });
  }
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) {
    throw new StorageError(driver, null, 'AddressNotAllowed',
      'The storage endpoint is not a public https address.', false);
  }
  return requestPinnedHttpsBody(resolved.target, {
    method: init.method, headers: init.headers, body,
    timeoutMs: init.timeoutMs ?? 30_000,
    maxResponseBytes: init.maxResponseBytes ?? 16 * 1024 * 1024,
  });
}

/** Refuse an unsafe object key before it reaches any driver. */
export function requireSafeKey(driver: StorageDriver, key: string): string {
  if (!isSafeObjectKey(key)) {
    throw new StorageError(driver, null, 'InvalidKey', 'The object key is not valid.', false);
  }
  return key;
}

/** Join the configured prefix and a caller key (both already validated). */
export function prefixedKey(prefix: string, key: string): string {
  return prefix ? `${prefix}/${key}` : key;
}

/** Strip the configured prefix from a provider key for the caller. */
export function unprefixedKey(prefix: string, key: string): string {
  return prefix && key.startsWith(`${prefix}/`) ? key.slice(prefix.length + 1) : key;
}

/** Decode the five XML entities providers use; anything else stays literal. */
export function xmlUnescape(text: string): string {
  return text
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** First `<tag>value</tag>` text (namespace-prefix tolerant), or null. */
export function xmlTag(xml: string, tag: string): string | null {
  const m = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${tag}(?:\\s[^>]*)?>([^<]{0,8192})</(?:[A-Za-z0-9_-]+:)?${tag}>`).exec(xml);
  return m ? xmlUnescape(m[1]!) : null;
}

/** Every `<tag>...</tag>` block (namespace-prefix tolerant). */
export function xmlBlocks(xml: string, tag: string): string[] {
  return xml.match(new RegExp(
    `<(?:[A-Za-z0-9_-]+:)?${tag}(?:\\s[^>]*)?>[\\s\\S]*?</(?:[A-Za-z0-9_-]+:)?${tag}>`, 'g')) ?? [];
}

/** RFC 3986 segment encoding (slash kept only when asked). */
export function encodePath(value: string, keepSlash = true): string {
  return value.split('/').map((seg) => encodeURIComponent(seg)
    .replace(/[!*'()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join(keepSlash ? '/' : '%2F');
}

/** Metadata keys every driver accepts (lowercase token), values bounded. */
export function cleanMetadata(metadata: Record<string, string>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(metadata)) {
    // Values ride in headers: control characters (CRLF above all) never pass.
    if (/^[a-z0-9-]{1,64}$/.test(k)) {
      out.push([k, v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 1024)]);
    }
  }
  return out;
}
