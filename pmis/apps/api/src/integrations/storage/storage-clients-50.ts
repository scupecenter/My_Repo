/**
 * Package 50 native clients: Azure Blob, Google Cloud Storage and WebDAV,
 * all over the pinned-https transport (resolve once, public addresses only,
 * redirects never followed). Same operation surface as the S3 client
 * (headBucket/listAll/put/get/head/remove/copy), continuation pagination
 * without a fixed cap, retry with backoff, and errors that never carry the
 * secret, the signature or the body. SFTP is package 59 only, never here.
 */
import { createHash, createHmac, createSign } from 'node:crypto';
import { requestPinnedHttpsBody, resolveWebhookUrl, retryAfterOf } from '../pinned-https';
import { S3Error, uriEncode, xmlTag, xmlUnescape, type S3HeadResult, type S3ObjectSummary } from './s3-client';
import { isSafeObjectKey } from './storage-connector';

export interface StorageClient {
  headBucket(): Promise<{ bucket: string; region: string }>;
  listAll(prefix?: string, pageSize?: number): Promise<S3ObjectSummary[]>;
  put(key: string, body: Buffer, contentType?: string, metadata?: Record<string, string>): Promise<{ etag: string | null }>;
  get(key: string, maxBytes?: number): Promise<{ body: Buffer; etag: string | null }>;
  head(key: string): Promise<S3HeadResult | null>;
  remove(key: string): Promise<void>;
  copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }>;
}

type Transport = (url: string, init: {
  method: string; headers: Record<string, string>; body?: Buffer; timeoutMs: number;
}) => Promise<{ status: number; body: Buffer; headers: Record<string, string> }>;

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

export abstract class PinnedStorageClient implements StorageClient {
  protected readonly transport?: Transport;
  protected readonly sleep: (ms: number) => Promise<void>;
  protected constructor(
    transport?: Transport,
    sleep: (ms: number) => Promise<void> =
      (ms) => new Promise((r) => { setTimeout(r, ms); }),
  ) {
    this.transport = transport;
    this.sleep = sleep;
  }

  protected checkKey(key: string): void {
    if (!isSafeObjectKey(key)) throw new S3Error(null, 'InvalidKey', 'The object key is not valid.', false);
  }

  protected async send(input: {
    method: string; url: string; headers: Record<string, string>;
    body?: Buffer; maxResponseBytes?: number; okStatuses?: number[];
  }): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
    let last: S3Error | null = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const res = this.transport
          ? await this.transport(input.url, {
            method: input.method, headers: input.headers, body: input.body, timeoutMs: 30_000,
          })
          : await this.pinned(input);
        const ok = input.okStatuses ?? [200, 201, 202, 204, 207];
        if (ok.includes(res.status)) return res;
        const retryable = RETRYABLE.has(res.status);
        last = new S3Error(res.status, `HTTP${res.status}`,
          res.status === 401 || res.status === 403
            ? 'The storage provider rejected the stored credential.'
            : `The storage provider answered ${res.status}.`, retryable);
        if (!retryable || attempt === 4) throw last;
        const retryAfter = retryAfterOf(res.headers);
        await this.sleep(retryAfter !== undefined
          ? Math.min(retryAfter, 30) * 1000
          : Math.min(8000, 250 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250));
      } catch (e) {
        if (e instanceof S3Error && !e.retryable) throw e;
        last = e instanceof S3Error ? e
          : new S3Error(null, 'Unreachable', 'The storage endpoint could not be reached (DNS, TLS or timeout).', true);
        if (attempt === 4) throw last;
        await this.sleep(Math.min(8000, 250 * 2 ** (attempt - 1)));
      }
    }
    throw last ?? new S3Error(null, 'Unreachable', 'The storage endpoint could not be reached.', true);
  }

  private async pinned(input: {
    method: string; url: string; headers: Record<string, string>;
    body?: Buffer; maxResponseBytes?: number;
  }): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
    const resolved = await resolveWebhookUrl(input.url);
    if ('error' in resolved) {
      throw new S3Error(null, 'AddressNotAllowed', 'The storage endpoint is not a public https address.', false);
    }
    return requestPinnedHttpsBody(resolved.target, {
      method: input.method, headers: input.headers, body: input.body,
      timeoutMs: 30_000, maxResponseBytes: input.maxResponseBytes ?? 16 * 1024 * 1024,
    });
  }

  abstract headBucket(): Promise<{ bucket: string; region: string }>;
  abstract listAll(prefix?: string, pageSize?: number): Promise<S3ObjectSummary[]>;
  abstract put(key: string, body: Buffer, contentType?: string, metadata?: Record<string, string>): Promise<{ etag: string | null }>;
  abstract get(key: string, maxBytes?: number): Promise<{ body: Buffer; etag: string | null }>;
  abstract head(key: string): Promise<S3HeadResult | null>;
  abstract remove(key: string): Promise<void>;
  abstract copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }>;
}

/* ---------------------------------------------------------- Azure Blob */

export interface AzureConfig { account: string; container: string; endpoint: string; prefix: string }
export interface AzureCredential { accountKey: string }

/** Azure SharedKey string-to-sign (pure; mock tests prove the shape). */
export function azureStringToSign(input: {
  method: string; contentLength: number; contentType: string; date: string;
  account: string; resource: string; query?: [string, string][];
  msHeaders?: Record<string, string>;
}): string {
  const ms = Object.entries(input.msHeaders ?? {})
    .map(([k, v]): [string, string] => [k.toLowerCase(), v.trim()])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}:${v}\n`).join('');
  const resource = `/${input.account}${input.resource}`
    + [...(input.query ?? [])].sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([k, v]) => `\n${k.toLowerCase()}:${v}`).join('');
  // VERB, Content-Encoding, Content-Language, Content-Length, Content-MD5,
  // Content-Type, Date (empty: x-ms-date carries it), If-Modified-Since,
  // If-Match, If-None-Match, If-Unmodified-Since, Range, then the
  // canonicalized x-ms headers (each line terminated) and the resource.
  const head = [
    input.method.toUpperCase(), '', '',
    input.contentLength > 0 ? String(input.contentLength) : '',
    '', input.contentType, '', '', '', '', '', '',
  ].join('\n');
  return `${head}\n${ms}${resource}`;
}

export class AzureBlobClient extends PinnedStorageClient {
  private readonly cfg: AzureConfig;
  private readonly credential: AzureCredential;
  constructor(
    cfg: AzureConfig,
    credential: AzureCredential,
    transport?: Transport,
    sleep?: (ms: number) => Promise<void>,
  ) { super(transport, sleep); this.cfg = cfg; this.credential = credential; }

  private fullKey(key: string): string {
    this.checkKey(key);
    return this.cfg.prefix ? `${this.cfg.prefix}/${key}` : key;
  }

  private async call(method: string, resource: string, query: [string, string][] = [],
    body: Buffer = Buffer.alloc(0), contentType = '', extraMs: Record<string, string> = {},
    maxResponseBytes?: number) {
    const date = new Date().toUTCString();
    const msHeaders = { 'x-ms-date': date, 'x-ms-version': '2023-11-03', ...extraMs };
    const sts = azureStringToSign({
      method, contentLength: body.length, contentType, date,
      account: this.cfg.account, resource, query, msHeaders,
    });
    const signature = createHmac('sha256', Buffer.from(this.credential.accountKey, 'base64'))
      .update(sts, 'utf8').digest('base64');
    const qs = query.map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`).join('&');
    return this.send({
      method,
      url: `${this.cfg.endpoint}${resource}${qs ? `?${qs}` : ''}`,
      headers: {
        ...msHeaders,
        ...(contentType ? { 'content-type': contentType } : {}),
        ...(body.length ? { 'content-length': String(body.length) } : {}),
        Authorization: `SharedKey ${this.cfg.account}:${signature}`,
      },
      body, maxResponseBytes,
    });
  }

  async headBucket(): Promise<{ bucket: string; region: string }> {
    await this.call('HEAD', `/${uriEncode(this.cfg.container)}`, [['restype', 'container']]);
    return { bucket: this.cfg.container, region: 'azure' };
  }

  async listAll(prefix = '', pageSize = 1000): Promise<S3ObjectSummary[]> {
    const fullPrefix = this.cfg.prefix ? `${this.cfg.prefix}/${prefix}`.replace(/\/$/, '') : prefix;
    const out: S3ObjectSummary[] = [];
    const seen = new Set<string>();
    let marker = '';
    for (;;) {
      const query: [string, string][] = [
        ['restype', 'container'], ['comp', 'list'],
        ['maxresults', String(Math.min(Math.max(pageSize, 1), 5000))],
      ];
      if (fullPrefix) query.push(['prefix', fullPrefix]);
      if (marker) query.push(['marker', marker]);
      const res = await this.call('GET', `/${uriEncode(this.cfg.container)}`, query);
      const xml = res.body.toString('utf8');
      for (const block of xml.match(/<Blob>[\s\S]*?<\/Blob>/g) ?? []) {
        const name = xmlTag(block, 'Name');
        if (!name) continue;
        out.push({
          key: this.cfg.prefix && name.startsWith(`${this.cfg.prefix}/`)
            ? name.slice(this.cfg.prefix.length + 1) : name,
          etag: xmlTag(block, 'Etag')?.replace(/"/g, '') ?? null,
          size: Number(xmlTag(block, 'Content-Length') ?? 0) || 0,
          lastModified: xmlTag(block, 'Last-Modified'),
          storageClass: xmlTag(block, 'BlobType'),
        });
      }
      const next = xmlTag(xml, 'NextMarker') ?? '';
      if (!next || seen.has(next)) return out;
      seen.add(next);
      marker = next;
    }
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}): Promise<{ etag: string | null }> {
    const ms: Record<string, string> = { 'x-ms-blob-type': 'BlockBlob' };
    for (const [k, v] of Object.entries(metadata)) {
      if (/^[a-z0-9-]{1,64}$/.test(k)) ms[`x-ms-meta-${k.replace(/-/g, '_')}`] = v.slice(0, 1024);
    }
    const res = await this.call('PUT',
      `/${uriEncode(this.cfg.container)}/${uriEncode(this.fullKey(key), false)}`,
      [], body, contentType, ms);
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024): Promise<{ body: Buffer; etag: string | null }> {
    const res = await this.call('GET',
      `/${uriEncode(this.cfg.container)}/${uriEncode(this.fullKey(key), false)}`,
      [], Buffer.alloc(0), '', {}, maxBytes);
    return { body: res.body, etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async head(key: string): Promise<S3HeadResult | null> {
    try {
      const res = await this.call('HEAD',
        `/${uriEncode(this.cfg.container)}/${uriEncode(this.fullKey(key), false)}`);
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (k.toLowerCase().startsWith('x-ms-meta-')) metadata[k.toLowerCase().slice(10)] = v;
      }
      return {
        etag: (res.headers.etag ?? '').replace(/"/g, '') || null,
        size: Number(res.headers['content-length'] ?? 0) || 0,
        contentType: res.headers['content-type'] ?? null,
        lastModified: res.headers['last-modified'] ?? null, metadata,
      };
    } catch (e) {
      if (e instanceof S3Error && e.status === 404) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    await this.call('DELETE',
      `/${uriEncode(this.cfg.container)}/${uriEncode(this.fullKey(key), false)}`);
  }

  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const source = `${this.cfg.endpoint}/${uriEncode(this.cfg.container)}/${uriEncode(this.fullKey(sourceKey), false)}`;
    const res = await this.call('PUT',
      `/${uriEncode(this.cfg.container)}/${uriEncode(this.fullKey(targetKey), false)}`,
      [], Buffer.alloc(0), '', { 'x-ms-copy-source': source });
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }
}

/* ------------------------------------------------- Google Cloud Storage */

export interface GcsConfig { bucket: string; project: string; prefix: string }
export interface GcsCredential { clientEmail: string; privateKey: string }

const b64url = (data: string | Buffer): string =>
  Buffer.from(data).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Service-account JWT (RS256) for the OAuth token exchange (pure). */
export function gcsServiceAccountJwt(credential: GcsCredential, now = new Date()): string {
  const iat = Math.floor(now.getTime() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: credential.clientEmail,
    scope: 'https://www.googleapis.com/auth/devstorage.read_write',
    aud: 'https://oauth2.googleapis.com/token',
    iat, exp: iat + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = b64url(signer.sign(credential.privateKey));
  return `${header}.${claims}.${signature}`;
}

export class GcsClient extends PinnedStorageClient {
  private token: { value: string; expiresAt: number } | null = null;
  private readonly cfg: GcsConfig;
  private readonly credential: GcsCredential;
  constructor(
    cfg: GcsConfig,
    credential: GcsCredential,
    transport?: Transport,
    sleep?: (ms: number) => Promise<void>,
  ) { super(transport, sleep); this.cfg = cfg; this.credential = credential; }

  private fullKey(key: string): string {
    this.checkKey(key);
    return this.cfg.prefix ? `${this.cfg.prefix}/${key}` : key;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const body = Buffer.from(new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: gcsServiceAccountJwt(this.credential),
    }).toString(), 'utf8');
    const res = await this.send({
      method: 'POST', url: 'https://oauth2.googleapis.com/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body,
    });
    const parsed = JSON.parse(res.body.toString('utf8')) as { access_token?: string; expires_in?: number };
    if (!parsed.access_token) {
      throw new S3Error(401, 'AuthFailed', 'The storage provider rejected the stored credential.', false);
    }
    this.token = {
      value: parsed.access_token,
      expiresAt: Date.now() + (parsed.expires_in ?? 3600) * 1000,
    };
    return this.token.value;
  }

  private async call(method: string, url: string, body: Buffer = Buffer.alloc(0),
    contentType = '', maxResponseBytes?: number) {
    const token = await this.accessToken();
    return this.send({
      method, url, body, maxResponseBytes,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(contentType ? { 'content-type': contentType } : {}),
        ...(body.length ? { 'content-length': String(body.length) } : {}),
      },
    });
  }

  private objectUrl(key: string): string {
    return `https://storage.googleapis.com/storage/v1/b/${uriEncode(this.cfg.bucket)}/o/${uriEncode(this.fullKey(key))}`;
  }

  async headBucket(): Promise<{ bucket: string; region: string }> {
    await this.call('GET',
      `https://storage.googleapis.com/storage/v1/b/${uriEncode(this.cfg.bucket)}?fields=name,location`);
    return { bucket: this.cfg.bucket, region: 'gcs' };
  }

  async listAll(prefix = '', pageSize = 1000): Promise<S3ObjectSummary[]> {
    const fullPrefix = this.cfg.prefix ? `${this.cfg.prefix}/${prefix}`.replace(/\/$/, '') : prefix;
    const out: S3ObjectSummary[] = [];
    const seen = new Set<string>();
    let pageToken = '';
    for (;;) {
      const query = new URLSearchParams({
        maxResults: String(Math.min(Math.max(pageSize, 1), 1000)),
        fields: 'items(name,etag,size,updated,storageClass),nextPageToken',
      });
      if (fullPrefix) query.set('prefix', fullPrefix);
      if (pageToken) query.set('pageToken', pageToken);
      const res = await this.call('GET',
        `https://storage.googleapis.com/storage/v1/b/${uriEncode(this.cfg.bucket)}/o?${query.toString()}`);
      const parsed = JSON.parse(res.body.toString('utf8')) as {
        items?: { name: string; etag?: string; size?: string; updated?: string; storageClass?: string }[];
        nextPageToken?: string;
      };
      for (const item of parsed.items ?? []) {
        out.push({
          key: this.cfg.prefix && item.name.startsWith(`${this.cfg.prefix}/`)
            ? item.name.slice(this.cfg.prefix.length + 1) : item.name,
          etag: item.etag ?? null, size: Number(item.size ?? 0) || 0,
          lastModified: item.updated ?? null, storageClass: item.storageClass ?? null,
        });
      }
      const next = parsed.nextPageToken ?? '';
      if (!next || seen.has(next)) return out;
      seen.add(next);
      pageToken = next;
    }
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}): Promise<{ etag: string | null }> {
    void metadata;
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${uriEncode(this.cfg.bucket)}/o`
      + `?uploadType=media&name=${uriEncode(this.fullKey(key))}`;
    const res = await this.call('POST', url, body, contentType);
    const parsed = JSON.parse(res.body.toString('utf8') || '{}') as { etag?: string };
    return { etag: parsed.etag ?? (res.headers.etag ?? '').replace(/"/g, '') ?? null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024): Promise<{ body: Buffer; etag: string | null }> {
    const res = await this.call('GET', `${this.objectUrl(key)}?alt=media`,
      Buffer.alloc(0), '', maxBytes);
    return { body: res.body, etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async head(key: string): Promise<S3HeadResult | null> {
    try {
      const res = await this.call('GET', this.objectUrl(key));
      const o = JSON.parse(res.body.toString('utf8')) as {
        etag?: string; size?: string; contentType?: string; updated?: string;
        metadata?: Record<string, string>;
      };
      return {
        etag: o.etag ?? null, size: Number(o.size ?? 0) || 0,
        contentType: o.contentType ?? null, lastModified: o.updated ?? null,
        metadata: o.metadata ?? {},
      };
    } catch (e) {
      if (e instanceof S3Error && e.status === 404) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    await this.call('DELETE', this.objectUrl(key));
  }

  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const url = `${this.objectUrl(sourceKey)}/copyTo/b/${uriEncode(this.cfg.bucket)}/o/${uriEncode(this.fullKey(targetKey))}`;
    const res = await this.call('POST', url);
    const parsed = JSON.parse(res.body.toString('utf8') || '{}') as { resource?: { etag?: string } };
    return { etag: parsed.resource?.etag ?? null };
  }
}

/* -------------------------------------------------------------- WebDAV */

export interface WebDavConfig { baseUrl: string; rootPath: string; prefix: string }
export interface WebDavCredential { username: string; password: string }

/** Parse one PROPFIND multistatus page (pure). */
export function parsePropfind(xml: string): { href: string; size: number; etag: string | null; modified: string | null; collection: boolean }[] {
  const out: { href: string; size: number; etag: string | null; modified: string | null; collection: boolean }[] = [];
  for (const block of xml.match(/<[^>]*response[^>]*>[\s\S]*?<\/[^>]*response>/g) ?? []) {
    const hrefRaw = /<[^>]*href[^>]*>([^<]+)<\/[^>]*href>/.exec(block)?.[1];
    if (!hrefRaw) continue;
    const size = /<[^>]*getcontentlength[^>]*>(\d+)</.exec(block)?.[1];
    const etag = /<[^>]*getetag[^>]*>([^<]+)</.exec(block)?.[1];
    const modified = /<[^>]*getlastmodified[^>]*>([^<]+)</.exec(block)?.[1];
    out.push({
      href: xmlUnescape(hrefRaw),
      size: Number(size ?? 0) || 0,
      etag: etag ? xmlUnescape(etag).replace(/"/g, '') : null,
      modified: modified ? xmlUnescape(modified) : null,
      collection: /<[^>]*collection\s*\/?>/.test(block),
    });
  }
  return out;
}

export class WebDavClient extends PinnedStorageClient {
  private readonly cfg: WebDavConfig;
  private readonly credential: WebDavCredential;
  constructor(
    cfg: WebDavConfig,
    credential: WebDavCredential,
    transport?: Transport,
    sleep?: (ms: number) => Promise<void>,
  ) { super(transport, sleep); this.cfg = cfg; this.credential = credential; }

  private fullKey(key: string): string {
    this.checkKey(key);
    return this.cfg.prefix ? `${this.cfg.prefix}/${key}` : key;
  }

  private urlFor(path: string): string {
    const base = this.cfg.baseUrl.replace(/\/+$/, '');
    const root = this.cfg.rootPath.replace(/^\/+|\/+$/g, '');
    const parts = [root, path].filter(Boolean).join('/');
    return `${base}/${parts.split('/').map((p) => uriEncode(p)).join('/')}`;
  }

  private async call(method: string, path: string, body: Buffer = Buffer.alloc(0),
    contentType = '', extra: Record<string, string> = {}, maxResponseBytes?: number) {
    const basic = Buffer.from(`${this.credential.username}:${this.credential.password}`, 'utf8')
      .toString('base64');
    return this.send({
      method, url: this.urlFor(path), body, maxResponseBytes,
      headers: {
        Authorization: `Basic ${basic}`,
        ...(contentType ? { 'content-type': contentType } : {}),
        ...(body.length ? { 'content-length': String(body.length) } : {}),
        ...extra,
      },
    });
  }

  async headBucket(): Promise<{ bucket: string; region: string }> {
    await this.call('PROPFIND', '', Buffer.from(
      '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>', 'utf8'),
      'application/xml', { Depth: '0' });
    return { bucket: this.cfg.rootPath || '/', region: 'webdav' };
  }

  /**
   * Recursive listing: PROPFIND Depth:1 per collection, following every
   * sub-collection. No fixed cap; a visited set stops link loops.
   */
  async listAll(prefix = ''): Promise<S3ObjectSummary[]> {
    const start = [this.cfg.prefix, prefix].filter(Boolean).join('/').replace(/\/$/, '');
    const out: S3ObjectSummary[] = [];
    const visited = new Set<string>();
    const queue: string[] = [start];
    while (queue.length > 0) {
      const dir = queue.shift()!;
      if (visited.has(dir)) continue;
      visited.add(dir);
      const res = await this.call('PROPFIND', dir, Buffer.from(
        '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><getcontentlength/><getetag/>'
        + '<getlastmodified/><resourcetype/></prop></propfind>', 'utf8'),
        'application/xml', { Depth: '1' });
      const rootPath = this.cfg.rootPath.replace(/^\/+|\/+$/g, '');
      for (const entry of parsePropfind(res.body.toString('utf8'))) {
        let rel = decodeURIComponent(new URL(entry.href, this.cfg.baseUrl).pathname)
          .replace(/^\/+/, '');
        if (rootPath && rel.startsWith(`${rootPath}/`)) rel = rel.slice(rootPath.length + 1);
        else if (rel === rootPath) rel = '';
        rel = rel.replace(/\/$/, '');
        if (rel === dir || rel === '') continue;
        if (entry.collection) { queue.push(rel); continue; }
        out.push({
          key: this.cfg.prefix && rel.startsWith(`${this.cfg.prefix}/`)
            ? rel.slice(this.cfg.prefix.length + 1) : rel,
          etag: entry.etag, size: entry.size,
          lastModified: entry.modified, storageClass: null,
        });
      }
    }
    return out;
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}): Promise<{ etag: string | null }> {
    void metadata;
    const full = this.fullKey(key);
    const parts = full.split('/').slice(0, -1);
    let dir = '';
    for (const part of parts) {
      dir = dir ? `${dir}/${part}` : part;
      await this.call('MKCOL', dir).catch((e: unknown) => {
        if (e instanceof S3Error && (e.status === 405 || e.status === 409)) return undefined;
        throw e;
      });
    }
    const res = await this.call('PUT', full, body, contentType);
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024): Promise<{ body: Buffer; etag: string | null }> {
    const res = await this.call('GET', this.fullKey(key), Buffer.alloc(0), '', {}, maxBytes);
    return { body: res.body, etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async head(key: string): Promise<S3HeadResult | null> {
    try {
      const res = await this.call('HEAD', this.fullKey(key));
      return {
        etag: (res.headers.etag ?? '').replace(/"/g, '') || null,
        size: Number(res.headers['content-length'] ?? 0) || 0,
        contentType: res.headers['content-type'] ?? null,
        lastModified: res.headers['last-modified'] ?? null, metadata: {},
      };
    } catch (e) {
      if (e instanceof S3Error && e.status === 404) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    await this.call('DELETE', this.fullKey(key));
  }

  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const res = await this.call('COPY', this.fullKey(sourceKey), Buffer.alloc(0), '',
      { Destination: this.urlFor(this.fullKey(targetKey)), Overwrite: 'T' });
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }
}

/** Content checksum marker for delivery dedupe (shared by all clients). */
export const contentMarker = (body: Buffer): string =>
  createHash('sha256').update(body).digest('hex');
