/**
 * Native WebDAV client (package 50): PROPFIND/GET/PUT/HEAD/DELETE/COPY/
 * MKCOL over the pinned-https transport with the sealed Basic or Bearer
 * credential. Redirects are never followed and every href a server returns
 * must stay on the configured origin under the configured collection, so a
 * hostile or compromised server cannot steer requests elsewhere (SSRF).
 * No SDK and no environment credential; the password/token never reaches
 * an error, a log or a response.
 */
import type { WebDavConnectorConfig, WebDavCredential } from './storage-connector';
import {
  StorageError, cleanMetadata, defaultSleep, encodePath, httpRequest,
  prefixedKey, requireSafeKey, retryDelayMs, unprefixedKey, withRetry,
  xmlBlocks, xmlTag, type HttpTransport, type Sleep, type StorageClient,
  type StorageHeadResult, type StorageObjectSummary,
} from './storage-driver';

export interface DavEntry {
  /** Path relative to the collection, '' for the collection itself. */
  relative: string;
  isCollection: boolean;
  size: number;
  etag: string | null;
  lastModified: string | null;
  contentType: string | null;
}

/**
 * Parse one PROPFIND multistatus body (pure; the mock-HTTP tests prove it).
 * Hrefs outside the configured origin/collection are dropped, never followed.
 */
export function parsePropfind(xml: string, baseUrl: string): DavEntry[] {
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  const out: DavEntry[] = [];
  for (const block of xmlBlocks(xml, 'response')) {
    const href = xmlTag(block, 'href');
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href, `${base.origin}/`);
    } catch {
      continue;
    }
    if (url.origin !== base.origin) continue;
    let path: string;
    try {
      path = decodeURIComponent(url.pathname).replace(/\/+$/, '');
    } catch {
      continue; // malformed percent-encoding: drop the entry, never follow it
    }
    if (path !== basePath && !path.startsWith(`${basePath}/`)) continue;
    const relative = path === basePath ? '' : path.slice(basePath.length + 1);
    if (relative.split('/').some((seg) => seg === '.' || seg === '..')) continue;
    const isCollection = /<(?:[A-Za-z0-9_-]+:)?collection\s*\/?>/.test(block);
    out.push({
      relative,
      isCollection,
      size: Number(xmlTag(block, 'getcontentlength') ?? 0) || 0,
      etag: xmlTag(block, 'getetag')?.replace(/"/g, '') ?? null,
      lastModified: xmlTag(block, 'getlastmodified'),
      contentType: xmlTag(block, 'getcontenttype'),
    });
  }
  return out;
}

const PROPFIND_BODY = Buffer.from(
  '<?xml version="1.0" encoding="utf-8"?>'
  + '<propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/>'
  + '<getetag/><getlastmodified/><getcontenttype/></prop></propfind>', 'utf8');

export class WebDavClient implements StorageClient {
  readonly driver = 'webdav' as const;
  readonly container: string;
  private readonly cfg: WebDavConnectorConfig;
  private readonly credential: WebDavCredential;
  private readonly transport?: HttpTransport;
  private readonly sleep: Sleep;

  constructor(cfg: WebDavConnectorConfig, credential: WebDavCredential,
    transport?: HttpTransport, sleep: Sleep = defaultSleep) {
    this.cfg = cfg;
    this.container = cfg.container;
    this.credential = credential;
    this.transport = transport;
    this.sleep = sleep;
  }

  private authHeader(): Record<string, string> {
    if (this.credential.bearerToken) {
      return { authorization: `Bearer ${this.credential.bearerToken}` };
    }
    const basic = Buffer.from(
      `${this.credential.username ?? ''}:${this.credential.password ?? ''}`, 'utf8')
      .toString('base64');
    return { authorization: `Basic ${basic}` };
  }

  private urlFor(relativeKey: string): string {
    return relativeKey
      ? `${this.cfg.baseUrl}/${encodePath(relativeKey)}`
      : this.cfg.baseUrl;
  }

  private async send(input: {
    method: string; relativeKey: string; headers?: Record<string, string>;
    body?: Buffer; maxResponseBytes?: number; okStatuses?: number[];
  }): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
    const body = input.body ?? Buffer.alloc(0);
    return withRetry('webdav', this.sleep, async (attempt) => {
      const res = await httpRequest('webdav', this.transport,
        this.urlFor(input.relativeKey), {
          method: input.method,
          headers: { ...this.authHeader(), ...(input.headers ?? {}) },
          body,
          maxResponseBytes: input.maxResponseBytes,
        });
      if ((res.status >= 200 && res.status < 300)
        || (input.okStatuses ?? []).includes(res.status)) return res;
      const retryable = [408, 425, 429, 500, 502, 503, 504].includes(res.status);
      const err = new StorageError('webdav', res.status, `HTTP${res.status}`,
        res.status === 401 || res.status === 403
          ? 'The WebDAV server rejected the stored credential.'
          : res.status >= 300 && res.status < 400
            ? 'The WebDAV server answered a redirect, which is never followed.'
            : `The WebDAV server answered ${res.status}.`, retryable);
      if (retryable) err.retryAfterMs = retryDelayMs(res.headers, attempt);
      throw err;
    });
  }

  private fullKey(key: string): string {
    return prefixedKey(this.cfg.prefix, requireSafeKey('webdav', key));
  }

  private async propfind(relativeKey: string, depth: '0' | '1'): Promise<DavEntry[]> {
    const res = await this.send({
      method: 'PROPFIND', relativeKey,
      headers: { depth, 'content-type': 'application/xml; charset=utf-8' },
      body: PROPFIND_BODY,
    });
    // Entries are relative to the collection root; rebase the requested
    // one and drop anything the server returned outside it, so a hostile
    // listing cannot inject keys outside the requested prefix.
    return parsePropfind(res.body.toString('utf8'), this.cfg.baseUrl)
      .filter((e) => !relativeKey || e.relative === relativeKey
        || e.relative.startsWith(`${relativeKey}/`))
      .map((e) => ({
        ...e,
        relative: relativeKey && e.relative.startsWith(`${relativeKey}/`)
          ? e.relative.slice(relativeKey.length + 1)
          : e.relative === relativeKey ? '' : e.relative,
      }));
  }

  async test(): Promise<{ container: string; detail: string }> {
    const entries = await this.propfind('', '0');
    if (entries.length === 0) {
      throw new StorageError('webdav', null, 'NotACollection',
        'The WebDAV base URL did not answer as a collection.', false);
    }
    return {
      container: this.container,
      detail: `WebDAV collection ${this.container} accepted the sealed credential.`,
    };
  }

  /** Recursive Depth-1 traversal; visited collections cannot loop forever. */
  async listAll(prefix = ''): Promise<StorageObjectSummary[]> {
    const root = prefixedKey(this.cfg.prefix, prefix).replace(/\/$/, '');
    const out: StorageObjectSummary[] = [];
    const visited = new Set<string>([root]);
    const queue: string[] = [root];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const entries = await this.propfind(current, '1');
      for (const entry of entries) {
        if (!entry.relative) continue;
        const full = current ? `${current}/${entry.relative}` : entry.relative;
        if (entry.isCollection) {
          if (!visited.has(full)) {
            visited.add(full);
            queue.push(full);
          }
          continue;
        }
        out.push({
          key: unprefixedKey(this.cfg.prefix, full),
          etag: entry.etag,
          size: entry.size,
          lastModified: entry.lastModified,
          storageClass: null,
        });
      }
    }
    return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  private async ensureParents(fullKey: string): Promise<void> {
    const segments = fullKey.split('/').slice(0, -1);
    let current = '';
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      // 405/301-free "already exists" answers are fine; redirects still refuse.
      await this.send({
        // 405/301 are the common "already a collection" answers; the
        // redirect itself is never followed.
        method: 'MKCOL', relativeKey: current, okStatuses: [405, 301],
      }).catch((e: unknown) => {
        if (e instanceof StorageError && e.status === 409) return;
        throw e;
      });
    }
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}): Promise<{ etag: string | null }> {
    const fullKey = this.fullKey(key);
    await this.ensureParents(fullKey);
    const headers: Record<string, string> = {
      'content-type': contentType,
      'content-length': String(body.length),
    };
    // Custom metadata rides as dead properties where the server keeps them;
    // the header form is the portable subset every server accepts.
    for (const [k, v] of cleanMetadata(metadata)) headers[`x-meta-${k}`] = v;
    const res = await this.send({
      method: 'PUT', relativeKey: fullKey, headers, body,
    });
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024)
    : Promise<{ body: Buffer; etag: string | null }> {
    const res = await this.send({
      method: 'GET', relativeKey: this.fullKey(key), maxResponseBytes: maxBytes,
    });
    return { body: res.body, etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }

  async head(key: string): Promise<StorageHeadResult | null> {
    try {
      const res = await this.send({ method: 'HEAD', relativeKey: this.fullKey(key) });
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (k.toLowerCase().startsWith('x-meta-')) metadata[k.toLowerCase().slice(7)] = v;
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
      await this.send({ method: 'DELETE', relativeKey: this.fullKey(key) });
    } catch (e) {
      if (e instanceof StorageError && e.status === 404) return;
      throw e;
    }
  }

  /** Server-side COPY; the destination stays on the configured origin. */
  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const target = this.fullKey(targetKey);
    await this.ensureParents(target);
    const res = await this.send({
      method: 'COPY', relativeKey: this.fullKey(sourceKey),
      headers: { destination: this.urlFor(target), overwrite: 'T' },
    });
    return { etag: (res.headers.etag ?? '').replace(/"/g, '') || null };
  }
}
