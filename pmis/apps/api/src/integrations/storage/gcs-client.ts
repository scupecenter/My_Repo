/**
 * Native Google Cloud Storage client (package 50): JSON API over the
 * pinned-https transport, authorized by a short-lived OAuth token minted
 * from the sealed service-account credential (RS256 JWT assertion signed
 * with node:crypto, exchanged at the token endpoint). No Google SDK and no
 * environment credential: bucket and endpoint come from the framework
 * configuration, the service account from the sealed vault secret, and the
 * token/private key never reaches an error, a log or a response.
 *
 * Operations: Get Bucket (Test Connection), List Objects with pageToken
 * pagination, multipart Insert (metadata included), Get media, Get object
 * metadata, Delete, Rewrite (server-side copy) with rewriteToken polling.
 */
import { createHash, createSign, randomUUID } from 'node:crypto';
import type { GcsConnectorConfig, GcsCredential } from './storage-connector';
import {
  StorageError, cleanMetadata, defaultSleep, httpRequest, prefixedKey,
  requireSafeKey, retryDelayMs, unprefixedKey, withRetry,
  type HttpTransport, type Sleep, type StorageClient, type StorageHeadResult,
  type StorageObjectSummary,
} from './storage-driver';

type Json = Record<string, unknown>;

const base64Url = (data: string | Buffer): string =>
  Buffer.from(data).toString('base64url');

/** The signed JWT assertion for the service-account token exchange (pure). */
export function gcsJwtAssertion(credential: GcsCredential, now = new Date()): string {
  const iat = Math.floor(now.getTime() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(JSON.stringify({
    iss: credential.clientEmail,
    scope: 'https://www.googleapis.com/auth/devstorage.read_write',
    aud: credential.tokenUri,
    iat,
    exp: iat + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(credential.privateKey).toString('base64url');
  return `${header}.${claims}.${signature}`;
}

/** Parse one List Objects page (pure; the mock-HTTP tests prove it). */
export function parseGcsListPage(body: Buffer): {
  objects: StorageObjectSummary[]; nextPageToken: string | null;
} {
  let parsed: Json;
  try {
    parsed = JSON.parse(body.toString('utf8')) as Json;
  } catch {
    // A malformed 200 must never read as an empty bucket: inbound sync
    // would stamp every mirrored object deleted.
    throw new StorageError('gcs', null, 'MalformedList',
      'Google Cloud Storage sent a malformed listing.', true);
  }
  const items = Array.isArray(parsed.items) ? (parsed.items as Json[]) : [];
  const objects: StorageObjectSummary[] = [];
  for (const item of items) {
    if (typeof item.name !== 'string' || !item.name) continue;
    objects.push({
      key: item.name,
      etag: typeof item.etag === 'string' ? item.etag.replace(/"/g, '') : null,
      size: Number(item.size ?? 0) || 0,
      lastModified: typeof item.updated === 'string' ? item.updated : null,
      storageClass: typeof item.storageClass === 'string' ? item.storageClass : null,
    });
  }
  return {
    objects,
    nextPageToken: typeof parsed.nextPageToken === 'string' && parsed.nextPageToken
      ? parsed.nextPageToken : null,
  };
}

/** Access tokens cached per credential fingerprint until near expiry. */
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export class GcsClient implements StorageClient {
  readonly driver = 'gcs' as const;
  readonly container: string;
  private readonly cfg: GcsConnectorConfig;
  private readonly credential: GcsCredential;
  private readonly transport?: HttpTransport;
  private readonly sleep: Sleep;

  constructor(cfg: GcsConnectorConfig, credential: GcsCredential,
    transport?: HttpTransport, sleep: Sleep = defaultSleep) {
    this.cfg = cfg;
    this.container = cfg.bucket;
    this.credential = credential;
    this.transport = transport;
    this.sleep = sleep;
  }

  private cacheKey(): string {
    return createHash('sha256')
      .update(`${this.credential.clientEmail}|${this.credential.privateKey}`)
      .digest('hex');
  }

  private async accessToken(): Promise<string> {
    const key = this.cacheKey();
    const cached = tokenCache.get(key);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const assertion = gcsJwtAssertion(this.credential);
    const body = Buffer.from(
      'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer'
      + `&assertion=${encodeURIComponent(assertion)}`, 'utf8');
    const res = await withRetry('gcs', this.sleep, async (attempt) => {
      const out = await httpRequest('gcs', this.transport, this.credential.tokenUri, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (out.status >= 200 && out.status < 300) return out;
      const retryable = [408, 429, 500, 502, 503, 504].includes(out.status);
      const err = new StorageError('gcs', out.status, `HTTP${out.status}`,
        out.status === 400 || out.status === 401 || out.status === 403
          ? 'Google rejected the stored service-account credential.'
          : `Google token endpoint answered ${out.status}.`, retryable);
      if (retryable) err.retryAfterMs = retryDelayMs(out.headers, attempt);
      throw err;
    });
    let parsed: Json = {};
    try {
      parsed = JSON.parse(res.body.toString('utf8')) as Json;
    } catch {
      parsed = {};
    }
    const token = typeof parsed.access_token === 'string' ? parsed.access_token : '';
    if (!token) {
      throw new StorageError('gcs', null, 'NoToken',
        'Google token endpoint returned no access token.', true);
    }
    const expiresIn = Number(parsed.expires_in ?? 3600) || 3600;
    tokenCache.set(key, { token, expiresAt: Date.now() + expiresIn * 1000 });
    return token;
  }

  private async send(input: {
    method: string; path: string; query?: [string, string][];
    headers?: Record<string, string>; body?: Buffer; maxResponseBytes?: number;
    upload?: boolean;
  }): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
    const body = input.body ?? Buffer.alloc(0);
    const base = input.upload
      ? `${this.cfg.endpoint}/upload/storage/v1`
      : `${this.cfg.endpoint}/storage/v1`;
    const queryString = (input.query ?? [])
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const url = `${base}${input.path}${queryString ? `?${queryString}` : ''}`;
    return withRetry('gcs', this.sleep, async (attempt) => {
      const token = await this.accessToken();
      const res = await httpRequest('gcs', this.transport, url, {
        method: input.method,
        headers: { ...(input.headers ?? {}), authorization: `Bearer ${token}` },
        body,
        maxResponseBytes: input.maxResponseBytes,
      });
      if (res.status >= 200 && res.status < 300) return res;
      if (res.status === 401) tokenCache.delete(this.cacheKey());
      // One retry with a freshly minted token (the cached one may have
      // been revoked); a second 401 is a credential failure, never retried.
      const retryable = [408, 429, 500, 502, 503, 504].includes(res.status)
        || (res.status === 401 && attempt === 1);
      const err = new StorageError('gcs', res.status, `HTTP${res.status}`,
        res.status === 401 || res.status === 403
          ? 'Google rejected the stored service-account credential.'
          : `Google Cloud Storage answered ${res.status}.`, retryable);
      if (retryable) err.retryAfterMs = retryDelayMs(res.headers, attempt);
      throw err;
    });
  }

  private bucketPath(): string {
    return `/b/${encodeURIComponent(this.cfg.bucket)}`;
  }

  private objectPath(key: string): string {
    return `${this.bucketPath()}/o/${encodeURIComponent(key)}`;
  }

  private fullKey(key: string): string {
    return prefixedKey(this.cfg.prefix, requireSafeKey('gcs', key));
  }

  async test(): Promise<{ container: string; detail: string }> {
    await this.send({ method: 'GET', path: this.bucketPath() });
    return {
      container: this.container,
      detail: `Google Cloud Storage bucket ${this.container} accepted the sealed credential.`,
    };
  }

  async listAll(prefix = ''): Promise<StorageObjectSummary[]> {
    const fullPrefix = this.cfg.prefix
      ? (prefix ? `${this.cfg.prefix}/${prefix}` : `${this.cfg.prefix}/`)
      : prefix;
    const out: StorageObjectSummary[] = [];
    const seenTokens = new Set<string>();
    let pageToken: string | null = null;
    for (;;) {
      const query: [string, string][] = [['maxResults', '1000']];
      if (fullPrefix) query.push(['prefix', fullPrefix]);
      if (pageToken) query.push(['pageToken', pageToken]);
      const res = await this.send({
        method: 'GET', path: `${this.bucketPath()}/o`, query,
      });
      const page = parseGcsListPage(res.body);
      for (const o of page.objects) {
        out.push({ ...o, key: unprefixedKey(this.cfg.prefix, o.key) });
      }
      if (!page.nextPageToken || seenTokens.has(page.nextPageToken)) return out;
      seenTokens.add(page.nextPageToken);
      pageToken = page.nextPageToken;
    }
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}): Promise<{ etag: string | null }> {
    const fullKey = this.fullKey(key);
    const boundary = `storage-${randomUUID()}`;
    const meta: Json = { name: fullKey, contentType };
    const custom = Object.fromEntries(cleanMetadata(metadata));
    if (Object.keys(custom).length > 0) meta.metadata = custom;
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`
        + `${JSON.stringify(meta)}\r\n--${boundary}\r\n`
        + `Content-Type: ${contentType}\r\n\r\n`, 'utf8'),
      body,
      Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
    ]);
    const res = await this.send({
      method: 'POST', path: `${this.bucketPath()}/o`, upload: true,
      query: [['uploadType', 'multipart']],
      headers: { 'content-type': `multipart/related; boundary=${boundary}` },
      body: payload,
    });
    let etag: string | null = null;
    try {
      const parsed = JSON.parse(res.body.toString('utf8')) as Json;
      etag = typeof parsed.etag === 'string' ? parsed.etag.replace(/"/g, '') : null;
    } catch {
      etag = null;
    }
    return { etag };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024)
    : Promise<{ body: Buffer; etag: string | null }> {
    const res = await this.send({
      method: 'GET', path: this.objectPath(this.fullKey(key)),
      query: [['alt', 'media']], maxResponseBytes: maxBytes,
    });
    return { body: res.body, etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async head(key: string): Promise<StorageHeadResult | null> {
    try {
      const res = await this.send({
        method: 'GET', path: this.objectPath(this.fullKey(key)),
      });
      const parsed = JSON.parse(res.body.toString('utf8')) as Json;
      const rawMeta = (parsed.metadata && typeof parsed.metadata === 'object'
        ? parsed.metadata : {}) as Json;
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawMeta)) {
        if (typeof v === 'string') metadata[k] = v;
      }
      return {
        etag: typeof parsed.etag === 'string' ? parsed.etag.replace(/"/g, '') : null,
        size: Number(parsed.size ?? 0) || 0,
        contentType: typeof parsed.contentType === 'string' ? parsed.contentType : null,
        lastModified: typeof parsed.updated === 'string' ? parsed.updated : null,
        metadata,
      };
    } catch (e) {
      if (e instanceof StorageError && e.status === 404) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await this.send({ method: 'DELETE', path: this.objectPath(this.fullKey(key)) });
    } catch (e) {
      if (e instanceof StorageError && e.status === 404) return;
      throw e;
    }
  }

  /** Server-side rewrite inside the bucket, following rewrite tokens. */
  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const source = this.objectPath(this.fullKey(sourceKey));
    const dest = `${this.bucketPath()}/o/${encodeURIComponent(this.fullKey(targetKey))}`;
    let rewriteToken: string | null = null;
    const seenTokens = new Set<string>();
    for (;;) {
      const query: [string, string][] = [];
      if (rewriteToken) query.push(['rewriteToken', rewriteToken]);
      const res = await this.send({
        method: 'POST', path: `${source}/rewriteTo${dest}`, query,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{}', 'utf8'),
      });
      let parsed: Json = {};
      try {
        parsed = JSON.parse(res.body.toString('utf8')) as Json;
      } catch {
        parsed = {};
      }
      if (parsed.done === true) {
        const resource = (parsed.resource && typeof parsed.resource === 'object'
          ? parsed.resource : {}) as Json;
        return {
          etag: typeof resource.etag === 'string'
            ? resource.etag.replace(/"/g, '') : null,
        };
      }
      const next = typeof parsed.rewriteToken === 'string' ? parsed.rewriteToken : null;
      if (!next || seenTokens.has(next)) {
        throw new StorageError('gcs', null, 'CopyFailed',
          'Google Cloud Storage copy did not complete.', true);
      }
      seenTokens.add(next);
      rewriteToken = next;
    }
  }
}
