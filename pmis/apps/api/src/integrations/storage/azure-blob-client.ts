/**
 * Native Azure Blob Storage client (package 50): Blob REST over the
 * pinned-https transport, signed with the sealed account key (SharedKey,
 * HMAC-SHA256) or carrying the sealed SAS token. No Azure SDK and no
 * environment credential: account, container and endpoint come from the
 * framework configuration, the key from the sealed vault secret, and the
 * SAS/signature never reaches an error, a log or a response.
 *
 * Operations: Get Container Properties (Test Connection), List Blobs with
 * marker pagination, Put Blob (content-MD5 for idempotent retry), Get Blob,
 * Get Blob Properties, Delete Blob, Copy Blob with copy-status polling.
 */
import { createHash, createHmac } from 'node:crypto';
import type { AzureConnectorConfig, AzureCredential } from './storage-connector';
import {
  StorageError, cleanMetadata, defaultSleep, encodePath, httpRequest,
  prefixedKey, requireSafeKey, retryDelayMs, unprefixedKey, withRetry, xmlBlocks,
  xmlTag, type HttpTransport, type Sleep, type StorageClient,
  type StorageHeadResult, type StorageObjectSummary,
} from './storage-driver';

const API_VERSION = '2023-11-03';

export interface AzureSignedRequest {
  url: string;
  headers: Record<string, string>;
}

/**
 * Sign one Blob REST request (pure, so the tests prove the canonical form).
 * `path` is the encoded resource path; query pairs are canonicalized sorted
 * by lowercase name, as SharedKey requires.
 */
export function signAzureRequest(input: {
  method: string;
  endpoint: string;
  accountName: string;
  path: string;
  query?: [string, string][];
  headers?: Record<string, string>;
  body: Buffer;
  contentType?: string;
  credential: AzureCredential;
  now?: Date;
}): AzureSignedRequest {
  const query = [...(input.query ?? [])];
  const queryString = query
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const headers: Record<string, string> = {
    ...(input.headers ?? {}),
    'x-ms-date': (input.now ?? new Date()).toUTCString(),
    'x-ms-version': API_VERSION,
  };
  if (input.credential.sasToken) {
    const sep = queryString ? '&' : '';
    return {
      url: `${input.endpoint}${input.path}?${queryString}${sep}${input.credential.sasToken}`,
      headers,
    };
  }
  const canonicalHeaders = Object.keys(headers)
    .filter((k) => k.toLowerCase().startsWith('x-ms-'))
    .map((k) => k.toLowerCase()).sort()
    .map((name) => `${name}:${String(headers[Object.keys(headers)
      .find((k) => k.toLowerCase() === name)!]).trim().replace(/\s+/g, ' ')}`)
    .join('\n');
  const canonicalQuery = [...query]
    .map(([k, v]): [string, string] => [k.toLowerCase(), v])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}:${v}`)
    .join('\n');
  const decodedPath = decodeURIComponent(input.path);
  const canonicalResource = `/${input.accountName}${decodedPath}`
    + (canonicalQuery ? `\n${canonicalQuery}` : '');
  const contentLength = input.body.length > 0 ? String(input.body.length) : '';
  const contentMd5 = input.headers?.['content-md5'] ?? '';
  const stringToSign = [
    input.method.toUpperCase(), '', '', contentLength, contentMd5,
    input.contentType ?? '', '', '', '', '', '', '',
    canonicalHeaders, canonicalResource,
  ].join('\n');
  const signature = createHmac('sha256',
    Buffer.from(input.credential.accountKey ?? '', 'base64'))
    .update(stringToSign, 'utf8').digest('base64');
  headers.Authorization = `SharedKey ${input.accountName}:${signature}`;
  return {
    url: `${input.endpoint}${input.path}${queryString ? `?${queryString}` : ''}`,
    headers,
  };
}

/** Parse one List Blobs page (pure; the mock-HTTP tests prove it). */
export function parseAzureListPage(xml: string): {
  objects: StorageObjectSummary[]; nextMarker: string | null;
} {
  const objects: StorageObjectSummary[] = [];
  for (const block of xmlBlocks(xml, 'Blob')) {
    const name = xmlTag(block, 'Name');
    if (!name) continue;
    objects.push({
      key: name,
      etag: xmlTag(block, 'Etag')?.replace(/"/g, '') ?? null,
      size: Number(xmlTag(block, 'Content-Length') ?? 0) || 0,
      lastModified: xmlTag(block, 'Last-Modified'),
      storageClass: xmlTag(block, 'AccessTier') ?? xmlTag(block, 'BlobType'),
    });
  }
  const marker = xmlTag(xml, 'NextMarker');
  return { objects, nextMarker: marker && marker.length > 0 ? marker : null };
}

export class AzureBlobClient implements StorageClient {
  readonly driver = 'azure' as const;
  readonly container: string;
  private readonly cfg: AzureConnectorConfig;
  private readonly credential: AzureCredential;
  private readonly transport?: HttpTransport;
  private readonly sleep: Sleep;

  constructor(cfg: AzureConnectorConfig, credential: AzureCredential,
    transport?: HttpTransport, sleep: Sleep = defaultSleep) {
    this.cfg = cfg;
    this.container = cfg.container;
    this.credential = credential;
    this.transport = transport;
    this.sleep = sleep;
  }

  private async send(input: {
    method: string; key?: string; query?: [string, string][];
    headers?: Record<string, string>; body?: Buffer; contentType?: string;
    maxResponseBytes?: number;
  }): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
    const body = input.body ?? Buffer.alloc(0);
    const path = `/${encodePath(this.cfg.container)}`
      + (input.key ? `/${encodePath(input.key)}` : '');
    return withRetry('azure', this.sleep, async (attempt) => {
      const signed = signAzureRequest({
        method: input.method, endpoint: this.cfg.endpoint,
        accountName: this.cfg.accountName, path, query: input.query,
        headers: input.headers, body, contentType: input.contentType,
        credential: this.credential,
      });
      const res = await httpRequest('azure', this.transport, signed.url, {
        method: input.method, headers: signed.headers, body,
        maxResponseBytes: input.maxResponseBytes,
      });
      if (res.status >= 200 && res.status < 300) return res;
      const code = xmlTag(res.body.toString('utf8'), 'Code') ?? `HTTP${res.status}`;
      const retryable = [408, 429, 500, 502, 503, 504].includes(res.status);
      const err = new StorageError('azure', res.status, code,
        res.status === 401 || res.status === 403
          ? 'Azure rejected the stored credential.'
          : `Azure answered ${res.status} (${code}).`, retryable);
      if (retryable) err.retryAfterMs = retryDelayMs(res.headers, attempt);
      throw err;
    });
  }

  private fullKey(key: string): string {
    return prefixedKey(this.cfg.prefix, requireSafeKey('azure', key));
  }

  async test(): Promise<{ container: string; detail: string }> {
    await this.send({ method: 'GET', query: [['restype', 'container']] });
    return {
      container: this.container,
      detail: `Azure container ${this.container} accepted the sealed credential.`,
    };
  }

  async listAll(prefix = ''): Promise<StorageObjectSummary[]> {
    const fullPrefix = this.cfg.prefix
      ? (prefix ? `${this.cfg.prefix}/${prefix}` : `${this.cfg.prefix}/`)
      : prefix;
    const out: StorageObjectSummary[] = [];
    const seenMarkers = new Set<string>();
    let marker: string | null = null;
    for (;;) {
      const query: [string, string][] = [
        ['restype', 'container'], ['comp', 'list'], ['maxresults', '5000'],
      ];
      if (fullPrefix) query.push(['prefix', fullPrefix]);
      if (marker) query.push(['marker', marker]);
      const res = await this.send({ method: 'GET', query });
      const text = res.body.toString('utf8');
      if (!text.includes('<EnumerationResults')) {
        throw new StorageError('azure', res.status, 'MalformedList',
          'Azure sent a malformed listing.', true);
      }
      const page = parseAzureListPage(text);
      for (const o of page.objects) {
        out.push({ ...o, key: unprefixedKey(this.cfg.prefix, o.key) });
      }
      if (!page.nextMarker || seenMarkers.has(page.nextMarker)) return out;
      seenMarkers.add(page.nextMarker);
      marker = page.nextMarker;
    }
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}): Promise<{ etag: string | null }> {
    const headers: Record<string, string> = {
      'x-ms-blob-type': 'BlockBlob',
      'content-type': contentType,
      'content-length': String(body.length),
      // Idempotent retry + integrity: the same key and MD5 converge to one blob.
      'content-md5': createHash('md5').update(body).digest('base64'),
    };
    for (const [k, v] of cleanMetadata(metadata)) headers[`x-ms-meta-${k}`] = v;
    const res = await this.send({
      method: 'PUT', key: this.fullKey(key), headers, body, contentType,
    });
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024)
    : Promise<{ body: Buffer; etag: string | null }> {
    const res = await this.send({
      method: 'GET', key: this.fullKey(key), maxResponseBytes: maxBytes,
    });
    return { body: res.body, etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async head(key: string): Promise<StorageHeadResult | null> {
    try {
      const res = await this.send({ method: 'HEAD', key: this.fullKey(key) });
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (k.toLowerCase().startsWith('x-ms-meta-')) metadata[k.toLowerCase().slice(10)] = v;
      }
      return {
        etag: (res.headers.etag ?? '').replace(/"/g, '') || null,
        size: Number(res.headers['content-length'] ?? 0) || 0,
        contentType: res.headers['content-type'] ?? null,
        lastModified: res.headers['last-modified'] ?? null,
        metadata,
      };
    } catch (e) {
      if (e instanceof StorageError && e.status === 404) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await this.send({ method: 'DELETE', key: this.fullKey(key) });
    } catch (e) {
      if (e instanceof StorageError && e.status === 404) return;
      throw e;
    }
  }

  /** Server-side copy inside the container, polling the copy status. */
  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const sourcePath = `/${encodePath(this.cfg.container)}/${encodePath(this.fullKey(sourceKey))}`;
    const sourceUrl = `${this.cfg.endpoint}${sourcePath}`
      + (this.credential.sasToken ? `?${this.credential.sasToken}` : '');
    const res = await this.send({
      method: 'PUT', key: this.fullKey(targetKey),
      headers: { 'x-ms-copy-source': sourceUrl },
    });
    let status = (res.headers['x-ms-copy-status'] ?? 'success').toLowerCase();
    const deadline = Date.now() + 120_000;
    while (status === 'pending' && Date.now() < deadline) {
      await this.sleep(1000);
      const head = await this.send({ method: 'HEAD', key: this.fullKey(targetKey) });
      status = (head.headers['x-ms-copy-status'] ?? 'success').toLowerCase();
      if (status === 'success') {
        return { etag: (head.headers.etag ?? '').replace(/"/g, '') || null };
      }
    }
    if (status !== 'success') {
      throw new StorageError('azure', null, 'CopyFailed',
        `Azure copy did not complete (${status}).`, status === 'pending');
    }
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }
}
