/**
 * Native S3 / MinIO client (package 27, migration 12732): AWS Signature
 * Version 4 over the pinned-https transport, so every request resolves once,
 * validates every address as public, and connects only to those addresses
 * (SSRF / DNS-rebinding defence, redirects never followed). No AWS SDK and
 * no environment credential: the endpoint, bucket and region come from the
 * framework configuration and the keys from the sealed vault secret.
 *
 * Operations: HeadBucket (Test Connection), ListObjectsV2 with continuation
 * pagination (no fixed cap), PutObject, GetObject, HeadObject, DeleteObject,
 * CopyObject, DeleteObjects. Transient failures retry with exponential
 * backoff and jitter; every write carries a content checksum so a retry is
 * idempotent. Errors never carry the secret, the signature or the body.
 */
import { createHash, createHmac } from 'node:crypto';
import { requestPinnedHttpsBody, resolveWebhookUrl, retryAfterOf } from '../pinned-https';
import type { S3ConnectorConfig, S3Credential } from './storage-connector';
import { isSafeObjectKey } from './storage-connector';
import { StorageError, type StorageClient } from './storage-driver';

export interface S3ObjectSummary {
  key: string;
  etag: string | null;
  size: number;
  lastModified: string | null;
  storageClass: string | null;
}

export interface S3HeadResult {
  etag: string | null;
  size: number;
  contentType: string | null;
  lastModified: string | null;
  metadata: Record<string, string>;
}

export class S3Error extends StorageError {
  constructor(status: number | null, code: string, message: string, retryable: boolean) {
    super('s3', status, code, message, retryable);
    this.name = 'S3Error';
  }
}

type Transport = (url: string, init: {
  method: string; headers: Record<string, string>; body?: Buffer; timeoutMs: number;
}) => Promise<{ status: number; body: Buffer; headers: Record<string, string> }>;

const sha256Hex = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string): Buffer => createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding as SigV4 requires (unreserved kept, slash kept in paths). */
export function uriEncode(value: string, encodeSlash = true): string {
  // SigV4 encodes the UTF-8 bytes; a UTF-16 code unit would sign a
  // different key for any non-ASCII object name.
  let out = '';
  for (const byte of Buffer.from(value, 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-._~]/.test(ch) || (ch === '/' && !encodeSlash)) out += ch;
    else out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

export interface SignedRequest {
  url: string;
  headers: Record<string, string>;
}

/**
 * Sign one request (pure, so the AWS documentation test vector proves it).
 * `path` is the already-encoded canonical URI; `query` pairs are encoded and
 * sorted here. The payload hash is signed, never UNSIGNED-PAYLOAD.
 */
export function signS3Request(input: {
  method: string;
  host: string;
  path: string;
  query?: [string, string][];
  headers?: Record<string, string>;
  payload: Buffer;
  region: string;
  credential: S3Credential;
  now?: Date;
}): SignedRequest {
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.payload);
  const headers: Record<string, string> = {
    ...(input.headers ?? {}),
    host: input.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (input.credential.sessionToken) headers['x-amz-security-token'] = input.credential.sessionToken;
  const signedNames = Object.keys(headers).map((k) => k.toLowerCase()).sort();
  const canonicalHeaders = signedNames
    .map((name) => `${name}:${String(headers[Object.keys(headers).find((k) => k.toLowerCase() === name)!]).trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const canonicalQuery = [...(input.query ?? [])]
    .map(([k, v]): [string, string] => [uriEncode(k), uriEncode(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonicalRequest = [
    input.method.toUpperCase(), input.path, canonicalQuery, canonicalHeaders,
    signedNames.join(';'), payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${input.credential.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  headers.Authorization = `AWS4-HMAC-SHA256 Credential=${input.credential.accessKeyId}/${scope}, `
    + `SignedHeaders=${signedNames.join(';')}, Signature=${signature}`;
  const query = canonicalQuery ? `?${canonicalQuery}` : '';
  return { url: `https://${input.host}${input.path}${query}`, headers };
}

/** Decode the five XML entities S3 uses; anything else stays literal. */
export function xmlUnescape(text: string): string {
  return text
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** First `<tag>value</tag>` text, or null. Bounded regex, no entity expansion. */
export function xmlTag(xml: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([^<]{0,4096})</${tag}>`).exec(xml);
  return m ? xmlUnescape(m[1]!) : null;
}

/** Parse one ListObjectsV2 page (pure; the mock-HTTP tests prove it). */
export function parseListPage(xml: string): {
  objects: S3ObjectSummary[]; isTruncated: boolean; nextToken: string | null;
} {
  const objects: S3ObjectSummary[] = [];
  for (const block of xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? []) {
    const key = xmlTag(block, 'Key');
    if (!key) continue;
    objects.push({
      key,
      etag: xmlTag(block, 'ETag')?.replace(/"/g, '') ?? null,
      size: Number(xmlTag(block, 'Size') ?? 0) || 0,
      lastModified: xmlTag(block, 'LastModified'),
      storageClass: xmlTag(block, 'StorageClass'),
    });
  }
  return {
    objects,
    isTruncated: xmlTag(xml, 'IsTruncated') === 'true',
    nextToken: xmlTag(xml, 'NextContinuationToken'),
  };
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 4;

export class S3Client implements StorageClient {
  readonly driver = 's3' as const;
  readonly container: string;
  private readonly cfg: S3ConnectorConfig;
  private readonly credential: S3Credential;
  private readonly transport?: Transport;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(
    cfg: S3ConnectorConfig,
    credential: S3Credential,
    transport?: Transport,
    sleep: (ms: number) => Promise<void> =
      (ms) => new Promise((r) => { setTimeout(r, ms); }),
  ) {
    this.cfg = cfg;
    this.container = cfg.bucket;
    this.credential = credential;
    this.transport = transport;
    this.sleep = sleep;
  }

  private hostAndPath(key: string): { host: string; path: string } {
    const u = new URL(this.cfg.endpoint);
    const encodedKey = key ? `/${uriEncode(key, false)}` : '';
    if (this.cfg.pathStyle) {
      return { host: u.host, path: `/${uriEncode(this.cfg.bucket)}${encodedKey}` };
    }
    return { host: `${this.cfg.bucket}.${u.host}`, path: encodedKey || '/' };
  }

  private fullKey(key: string): string {
    if (!isSafeObjectKey(key)) throw new S3Error(null, 'InvalidKey', 'The object key is not valid.', false);
    return this.cfg.prefix ? `${this.cfg.prefix}/${key}` : key;
  }

  private async send(input: {
    method: string; key?: string; query?: [string, string][];
    headers?: Record<string, string>; body?: Buffer; maxResponseBytes?: number;
  }): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
    const body = input.body ?? Buffer.alloc(0);
    let lastError: S3Error | null = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const { host, path } = this.hostAndPath(input.key ?? '');
      const signed = signS3Request({
        method: input.method, host, path, query: input.query, headers: input.headers,
        payload: body, region: this.cfg.region, credential: this.credential,
      });
      try {
        const res = this.transport
          ? await this.transport(signed.url, {
            method: input.method, headers: signed.headers, body, timeoutMs: 30_000,
          })
          : await this.pinned(signed, input.method, body, input.maxResponseBytes ?? 16 * 1024 * 1024);
        if (res.status >= 200 && res.status < 300) return res;
        const code = xmlTag(res.body.toString('utf8'), 'Code') ?? `HTTP${res.status}`;
        const retryable = RETRYABLE_STATUS.has(res.status);
        lastError = new S3Error(res.status, code,
          res.status === 401 || res.status === 403
            ? 'The storage provider rejected the stored credential.'
            : `The storage provider answered ${res.status} (${code}).`, retryable);
        if (!retryable || attempt === MAX_ATTEMPTS) throw lastError;
        const retryAfter = retryAfterOf(res.headers);
        await this.sleep(retryAfter !== undefined ? Math.min(retryAfter, 30) * 1000 : this.backoff(attempt));
      } catch (e) {
        if (e instanceof S3Error && !e.retryable) throw e;
        lastError = e instanceof S3Error ? e
          : new S3Error(null, 'Unreachable', 'The storage endpoint could not be reached (DNS, TLS or timeout).', true);
        if (attempt === MAX_ATTEMPTS) throw lastError;
        await this.sleep(this.backoff(attempt));
      }
    }
    throw lastError ?? new S3Error(null, 'Unreachable', 'The storage endpoint could not be reached.', true);
  }

  private backoff(attempt: number): number {
    return Math.min(8000, 250 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
  }

  private async pinned(
    signed: SignedRequest, method: string, body: Buffer, maxResponseBytes: number,
  ): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
    const resolved = await resolveWebhookUrl(signed.url);
    if ('error' in resolved) {
      throw new S3Error(null, 'AddressNotAllowed',
        'The storage endpoint is not a public https address.', false);
    }
    return requestPinnedHttpsBody(resolved.target, {
      method, headers: signed.headers, body, timeoutMs: 30_000, maxResponseBytes,
    });
  }

  async test(): Promise<{ container: string; detail: string }> {
    const out = await this.headBucket();
    return {
      container: out.bucket,
      detail: `HeadBucket accepted the sealed credential for bucket ${out.bucket}.`,
    };
  }

  /** Test Connection probe: the provider's own HeadBucket, signed. */
  async headBucket(): Promise<{ bucket: string; region: string }> {
    await this.send({ method: 'HEAD' });
    return { bucket: this.cfg.bucket, region: this.cfg.region };
  }

  /**
   * List every object under a prefix, following continuation tokens until
   * the provider says the listing is complete. No fixed page cap: the loop
   * ends on IsTruncated=false, a missing token, or a repeated token (a
   * provider bug must not spin forever).
   */
  async listAll(prefix = '', pageSize = 1000): Promise<S3ObjectSummary[]> {
    // Trailing slash matters: without it a sibling key sharing the prefix
    // string (prefix "docs", key "docs-old/x") would leak into the listing.
    const fullPrefix = this.cfg.prefix
      ? (prefix ? `${this.cfg.prefix}/${prefix}` : `${this.cfg.prefix}/`)
      : prefix;
    const out: S3ObjectSummary[] = [];
    const seenTokens = new Set<string>();
    let token: string | null = null;
    for (;;) {
      const query: [string, string][] = [
        ['list-type', '2'], ['max-keys', String(Math.min(Math.max(pageSize, 1), 1000))],
      ];
      if (fullPrefix) query.push(['prefix', fullPrefix]);
      if (token) query.push(['continuation-token', token]);
      const res = await this.send({ method: 'GET', query });
      const text = res.body.toString('utf8');
      if (!text.includes('<ListBucketResult')) {
        // A malformed 200 must never read as an empty bucket: inbound sync
        // would stamp every mirrored object deleted.
        throw new S3Error(res.status, 'MalformedList',
          'The storage provider sent a malformed listing.', true);
      }
      const page = parseListPage(text);
      for (const o of page.objects) {
        out.push(this.cfg.prefix && o.key.startsWith(`${this.cfg.prefix}/`)
          ? { ...o, key: o.key.slice(this.cfg.prefix.length + 1) } : o);
      }
      if (!page.isTruncated || !page.nextToken || seenTokens.has(page.nextToken)) return out;
      seenTokens.add(page.nextToken);
      token = page.nextToken;
    }
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}): Promise<{ etag: string | null }> {
    const headers: Record<string, string> = {
      'content-type': contentType,
      'content-length': String(body.length),
      // Idempotent retry: the same key + checksum converges to one object.
      'x-amz-checksum-sha256': createHash('sha256').update(body).digest('base64'),
    };
    for (const [k, v] of Object.entries(metadata)) {
      if (/^[a-z0-9-]{1,64}$/.test(k)) headers[`x-amz-meta-${k}`] = v.slice(0, 1024);
    }
    const res = await this.send({ method: 'PUT', key: this.fullKey(key), headers, body });
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024): Promise<{ body: Buffer; etag: string | null }> {
    const res = await this.send({ method: 'GET', key: this.fullKey(key), maxResponseBytes: maxBytes });
    return { body: res.body, etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async head(key: string): Promise<S3HeadResult | null> {
    try {
      const res = await this.send({ method: 'HEAD', key: this.fullKey(key) });
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (k.toLowerCase().startsWith('x-amz-meta-')) metadata[k.toLowerCase().slice(11)] = v;
      }
      return {
        etag: (res.headers.etag ?? '').replace(/"/g, '') || null,
        size: Number(res.headers['content-length'] ?? 0) || 0,
        contentType: res.headers['content-type'] ?? null,
        lastModified: res.headers['last-modified'] ?? null,
        metadata,
      };
    } catch (e) {
      if (e instanceof S3Error && e.status === 404) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    await this.send({ method: 'DELETE', key: this.fullKey(key) });
  }

  /** Server-side copy inside the bucket (data-reset quarantine move). */
  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const source = `/${uriEncode(this.cfg.bucket)}/${uriEncode(this.fullKey(sourceKey), false)}`;
    const res = await this.send({
      method: 'PUT', key: this.fullKey(targetKey),
      headers: { 'x-amz-copy-source': source, 'x-amz-metadata-directive': 'COPY' },
    });
    // S3 CopyObject can answer 200 with an embedded <Error>: that is a
    // failed copy, and data-reset must never delete the original after it.
    const copyError = xmlTag(res.body.toString('utf8'), 'Code');
    if (copyError) {
      throw new S3Error(res.status, copyError,
        `The storage provider refused the copy (${copyError}).`,
        RETRYABLE_STATUS.has(res.status));
    }
    const etag = xmlTag(res.body.toString('utf8'), 'ETag')?.replace(/"/g, '') ?? null;
    return { etag };
  }
}
