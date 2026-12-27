import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectorTemplate, evaluateSmokeGate } from '../src/integrations/framework/connector-templates';
import { templateById } from '../src/integrations/framework/activation';
import { AzureBlobClient, parseAzureListPage, signAzureRequest } from '../src/integrations/storage/azure-blob-client';
import { FtpClient, parseFtpList, parseMlsd, type FtpSocket } from '../src/integrations/storage/ftp-client';
import { GcsClient, gcsJwtAssertion, parseGcsListPage } from '../src/integrations/storage/gcs-client';
import {
  SshReader, fingerprintMatches, parseOpenSshPrivateKey, sshFingerprint,
  sshMpint, sshString, sshUint32, verifyHostSignature,
} from '../src/integrations/storage/sftp-client';
import { WebDavClient, parsePropfind } from '../src/integrations/storage/webdav-client';
import {
  isStorageTemplate, parseStorageConfig, parseStorageSecret,
  storageDriverForTemplate,
  type AzureConnectorConfig, type FtpConnectorConfig, type GcsConnectorConfig,
  type WebDavConnectorConfig,
} from '../src/integrations/storage/storage-connector';

/** Packages 50 + 59 (12733): Azure Blob, GCS, WebDAV, FTP, SFTP drivers. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '12733_storage_connector_drivers', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '12733_storage_connector_drivers.sql'), 'utf8');
const noSleep = async () => undefined;

const azureCfg: AzureConnectorConfig = {
  driver: 'azure', templateKey: 'azure_blob_storage', container: 'docs',
  prefix: '', conflictPolicy: 'manual', inboundEnabled: true, documentStore: true,
  endpoint: 'https://acct.blob.core.windows.net', accountName: 'acct',
};
const gcsCfg: GcsConnectorConfig = {
  driver: 'gcs', templateKey: 'gcs_storage', container: 'docs-bucket',
  prefix: '', conflictPolicy: 'manual', inboundEnabled: true, documentStore: true,
  endpoint: 'https://storage.googleapis.com', bucket: 'docs-bucket', projectId: '',
};
const davCfg: WebDavConnectorConfig = {
  driver: 'webdav', templateKey: 'webdav_storage', container: '/dav/docs',
  prefix: '', conflictPolicy: 'manual', inboundEnabled: true, documentStore: true,
  baseUrl: 'https://dav.example.com/dav/docs',
};
const ftpCfg: FtpConnectorConfig = {
  driver: 'ftp', templateKey: 'ftp_storage', container: '/docs',
  prefix: '', conflictPolicy: 'manual', inboundEnabled: true, documentStore: true,
  host: 'ftp.example.com', port: 21, username: 'storage', basePath: '/docs',
  tlsMode: 'explicit',
};

describe('catalogue (packages 50 + 59)', () => {
  it('every driver template exists in both catalogues, OFF shape, no secret defaults', () => {
    const expected: [string, string, string][] = [
      ['azure_blob_storage', 'azure-blob', 'azure-blob-storage'],
      ['gcs_storage', 'google-cloud-storage', 'gcs-storage'],
      ['webdav_storage', 'webdav', 'webdav-storage'],
      ['ftp_storage', 'ftp', 'ftp-storage'],
      ['sftp_storage', 'sftp', 'sftp-storage'],
    ];
    for (const [key, provider, activationId] of expected) {
      const t = connectorTemplate(key)!;
      expect(t).not.toBeNull();
      expect(t.provider).toBe(provider);
      expect(t.smoke_checks).toContain('container_access');
      expect(JSON.stringify(t.config_defaults).toLowerCase()).not.toContain('secret');
      expect(JSON.stringify(t.config_defaults).toLowerCase()).not.toContain('password');
      const a = templateById(activationId)!;
      expect(a.provider).toBe(provider);
      expect(a.secretFields.length).toBe(1);
      expect(isStorageTemplate(key)).toBe(true);
      expect(t.tab).toBe(6);
      expect(t.default_enabled).toBe(false);
      expect(t.label_ar).toBeTruthy();
      expect(t.label_en).toBeTruthy();
    }
    expect(storageDriverForTemplate('sftp_storage')).toBe('sftp');
    expect(storageDriverForTemplate('teams')).toBeNull();
  });

  it('smoke gate refuses a missing container_access check', () => {
    const t = connectorTemplate('azure_blob_storage')!;
    const partial = t.smoke_checks.filter((n) => n !== 'container_access')
      .map((name) => ({ name, ok: true, detail: 'ok' }));
    expect(evaluateSmokeGate(t, partial).ok).toBe(false);
    const full = t.smoke_checks.map((name) => ({ name, ok: true, detail: 'ok' }));
    expect(evaluateSmokeGate(t, full).ok).toBe(true);
  });
});

describe('config + sealed secret parsing', () => {
  it('parses every driver config and refuses unsafe shapes', () => {
    expect('config' in parseStorageConfig({
      template_key: 'azure_blob_storage', account_name: 'acct1', container: 'docs',
    })).toBe(true);
    expect('error' in parseStorageConfig({
      template_key: 'azure_blob_storage', account_name: 'Bad_Name', container: 'docs',
    })).toBe(true);
    expect('config' in parseStorageConfig({
      template_key: 'gcs_storage', bucket: 'docs-bucket',
    })).toBe(true);
    expect('error' in parseStorageConfig({
      template_key: 'webdav_storage', base_url: 'http://dav.example.com/docs',
    })).toBe(true);
    expect('error' in parseStorageConfig({
      template_key: 'webdav_storage', base_url: 'https://user:pass@dav.example.com/docs',
    })).toBe(true);
    const ftp = parseStorageConfig({
      template_key: 'ftp_storage', host: 'ftp.example.com', username: 'storage',
    });
    expect('config' in ftp && ftp.config.driver === 'ftp' && ftp.config.tlsMode).toBe('explicit');
    expect('error' in parseStorageConfig({
      template_key: 'ftp_storage', host: 'localhost', username: 'storage',
    })).toBe(true);
    // Plain FTP would send the sealed password unencrypted: refused.
    expect('error' in parseStorageConfig({
      template_key: 'ftp_storage', host: 'ftp.example.com', username: 'storage',
      ftp_tls: 'none',
    })).toBe(true);
    // Endpoint paths would silently change the signed resource: refused.
    expect('error' in parseStorageConfig({
      template_key: 'azure_blob_storage', account_name: 'acct1', container: 'docs',
      base_url: 'https://acct1.blob.core.windows.net/extra',
    })).toBe(true);
    // SFTP without a pinned host-key fingerprint never parses.
    expect('error' in parseStorageConfig({
      template_key: 'sftp_storage', host: 'sftp.example.com', username: 'storage',
    })).toBe(true);
    expect('config' in parseStorageConfig({
      template_key: 'sftp_storage', host: 'sftp.example.com', username: 'storage',
      host_key_fingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    })).toBe(true);
    expect('error' in parseStorageConfig({
      template_key: 'sftp_storage', host: 'sftp.example.com', username: 'storage',
      base_path: '/docs/../etc', host_key_fingerprint: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    })).toBe(true);
  });

  it('sealed secret envelopes parse per driver and refuse plain text', () => {
    expect(parseStorageSecret('azure', JSON.stringify({
      account_key: Buffer.alloc(64, 7).toString('base64'),
    }))).toBeTruthy();
    expect(parseStorageSecret('azure', JSON.stringify({
      sas_token: 'sv=2023-11-03&sig=abc',
    }))).toEqual({ sasToken: 'sv=2023-11-03&sig=abc' });
    expect(parseStorageSecret('gcs', JSON.stringify({
      client_email: 'svc@proj.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----',
    }))).toBeTruthy();
    expect(parseStorageSecret('webdav', JSON.stringify({
      username: 'dav', password: 'pw',
    }))).toEqual({ username: 'dav', password: 'pw' });
    expect(parseStorageSecret('ftp', JSON.stringify({ password: 'pw' })))
      .toEqual({ password: 'pw' });
    expect(parseStorageSecret('sftp', JSON.stringify({
      private_key: '-----BEGIN OPENSSH PRIVATE KEY-----\nx',
    }))).toBeTruthy();
    for (const driver of ['azure', 'gcs', 'webdav', 'ftp', 'sftp'] as const) {
      expect(parseStorageSecret(driver, 'plain-secret')).toBeNull();
      expect(parseStorageSecret(driver, null)).toBeNull();
    }
  });

  it('no storage environment variables remain in config', () => {
    const config = readFileSync(join(root, 'apps', 'api', 'src', 'config', 'config.ts'), 'utf8');
    for (const name of ['AZURE_STORAGE', 'GOOGLE_APPLICATION_CREDENTIALS',
      'WEBDAV_', 'FTP_HOST', 'FTP_PASSWORD', 'SFTP_HOST', 'SFTP_PASSWORD']) {
      expect(config).not.toContain(name);
    }
  });
});

describe('Azure Blob over mock HTTP', () => {
  const credential = { accountKey: Buffer.alloc(64, 3).toString('base64') };

  it('signs SharedKey deterministically without leaking the key', () => {
    const signed = signAzureRequest({
      method: 'GET', endpoint: azureCfg.endpoint, accountName: 'acct',
      path: '/docs', query: [['restype', 'container']],
      body: Buffer.alloc(0), credential, now: new Date('2026-12-27T00:00:00Z'),
    });
    expect(signed.headers.Authorization).toMatch(/^SharedKey acct:[A-Za-z0-9+/]+={0,2}$/);
    expect(JSON.stringify(signed.headers)).not.toContain(credential.accountKey);
    expect(signed.url).toBe('https://acct.blob.core.windows.net/docs?restype=container');
  });

  it('test/list pagination/put/get/head/copy/delete round-trip', async () => {
    const store = new Map<string, Buffer>();
    const seen: string[] = [];
    const client = new AzureBlobClient(azureCfg, credential, async (url, init) => {
      seen.push(`${init.method} ${url}`);
      expect(init.headers.Authorization).toContain('SharedKey acct:');
      const u = new URL(url);
      const key = decodeURIComponent(u.pathname.replace(/^\/docs\/?/, ''));
      if (init.method === 'GET' && u.searchParams.get('comp') === 'list') {
        const marker = u.searchParams.get('marker');
        const names = [...store.keys()].sort();
        const page = marker ? names.slice(1) : names.slice(0, 1);
        const xml = '<EnumerationResults><Blobs>'
          + page.map((n) => `<Blob><Name>${n}</Name><Properties><Etag>"e-${n}"</Etag>`
            + `<Content-Length>${store.get(n)!.length}</Content-Length></Properties></Blob>`).join('')
          + `</Blobs>${marker ? '<NextMarker/>' : '<NextMarker>m1</NextMarker>'}</EnumerationResults>`;
        return { status: 200, body: Buffer.from(xml), headers: {} };
      }
      if (init.method === 'GET' && u.searchParams.get('restype') === 'container') {
        return { status: 200, body: Buffer.alloc(0), headers: {} };
      }
      if (init.method === 'PUT' && init.headers['x-ms-copy-source']) {
        const source = decodeURIComponent(new URL(init.headers['x-ms-copy-source']).pathname
          .replace(/^\/docs\//, ''));
        store.set(key, store.get(source)!);
        return { status: 202, body: Buffer.alloc(0),
          headers: { etag: '"copy"', 'x-ms-copy-status': 'success' } };
      }
      if (init.method === 'PUT') {
        expect(init.headers['content-md5']).toBeTruthy();
        store.set(key, init.body ?? Buffer.alloc(0));
        return { status: 201, body: Buffer.alloc(0), headers: { etag: '"put"' } };
      }
      if (init.method === 'GET') {
        const body = store.get(key);
        return body
          ? { status: 200, body, headers: { etag: '"get"' } }
          : { status: 404, body: Buffer.from('<Error><Code>BlobNotFound</Code></Error>'), headers: {} };
      }
      if (init.method === 'HEAD') {
        const body = store.get(key);
        return body
          ? { status: 200, body: Buffer.alloc(0),
              headers: { etag: '"head"', 'content-length': String(body.length) } }
          : { status: 404, body: Buffer.alloc(0), headers: {} };
      }
      if (init.method === 'DELETE') {
        store.delete(key);
        return { status: 202, body: Buffer.alloc(0), headers: {} };
      }
      return { status: 500, body: Buffer.alloc(0), headers: {} };
    }, noSleep);
    await expect(client.test()).resolves.toMatchObject({ container: 'docs' });
    await client.put('docs/a.txt', Buffer.from('hello'));
    await client.put('docs/b.txt', Buffer.from('world!'));
    const listed = await client.listAll('');
    expect(listed.map((o) => o.key)).toEqual(['docs/a.txt', 'docs/b.txt']);
    expect((await client.get('docs/a.txt')).body.toString()).toBe('hello');
    expect((await client.head('docs/b.txt'))?.size).toBe(6);
    expect(await client.head('docs/missing.txt')).toBeNull();
    await client.copy('docs/a.txt', 'docs/c.txt');
    expect(store.get('docs/c.txt')?.toString()).toBe('hello');
    await client.remove('docs/c.txt');
    expect(store.has('docs/c.txt')).toBe(false);
    expect(seen.length).toBeGreaterThan(6);
  });

  it('parseAzureListPage reads marker pagination', () => {
    const page = parseAzureListPage(
      '<EnumerationResults><Blobs><Blob><Name>a&amp;b</Name><Properties>'
      + '<Etag>"x"</Etag><Content-Length>5</Content-Length></Properties></Blob></Blobs>'
      + '<NextMarker>next</NextMarker></EnumerationResults>');
    expect(page.objects[0]).toMatchObject({ key: 'a&b', etag: 'x', size: 5 });
    expect(page.nextMarker).toBe('next');
  });
});

describe('Google Cloud Storage over mock HTTP', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const credential = {
    clientEmail: 'svc@proj.iam.gserviceaccount.com',
    privateKey: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    tokenUri: 'https://oauth2.googleapis.com/token',
  };

  it('mints a signed JWT assertion without leaking the private key', () => {
    const jwt = gcsJwtAssertion(credential, new Date('2026-12-27T00:00:00Z'));
    const [header, claims] = jwt.split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString()).alg).toBe('RS256');
    const parsed = JSON.parse(Buffer.from(claims!, 'base64url').toString());
    expect(parsed.iss).toBe(credential.clientEmail);
    expect(parsed.scope).toContain('devstorage.read_write');
    expect(jwt).not.toContain('PRIVATE KEY');
  });

  it('test/list pagination/put/get/head/copy/delete round-trip', async () => {
    const store = new Map<string, Buffer>();
    let tokenCalls = 0;
    const client = new GcsClient(gcsCfg, credential, async (url, init) => {
      if (url.includes('oauth2.googleapis.com')) {
        tokenCalls += 1;
        expect((init.body ?? Buffer.alloc(0)).toString()).toContain('assertion=');
        return { status: 200, headers: {},
          body: Buffer.from(JSON.stringify({ access_token: 'tok', expires_in: 3600 })) };
      }
      expect(init.headers.authorization).toBe('Bearer tok');
      const u = new URL(url);
      if (init.method === 'GET' && u.pathname === '/storage/v1/b/docs-bucket') {
        return { status: 200, body: Buffer.from('{}'), headers: {} };
      }
      if (init.method === 'GET' && u.pathname === '/storage/v1/b/docs-bucket/o') {
        const names = [...store.keys()].sort();
        const page = u.searchParams.get('pageToken') ? names.slice(1) : names.slice(0, 1);
        return { status: 200, headers: {}, body: Buffer.from(JSON.stringify({
          items: page.map((n) => ({ name: n, etag: `e-${n}`, size: String(store.get(n)!.length) })),
          ...(u.searchParams.get('pageToken') ? {} : { nextPageToken: 'p1' }),
        })) };
      }
      if (init.method === 'POST' && u.pathname.includes('/upload/')) {
        const text = (init.body ?? Buffer.alloc(0)).toString('latin1');
        const name = /"name":"([^"]+)"/.exec(text)![1]!;
        const firstBreak = text.indexOf('\r\n\r\n');
        const bodyStart = text.indexOf('\r\n\r\n', firstBreak + 4) + 4;
        const bodyEnd = text.lastIndexOf('\r\n--storage-');
        store.set(name, Buffer.from(text.slice(bodyStart, bodyEnd), 'latin1'));
        return { status: 200, headers: {},
          body: Buffer.from(JSON.stringify({ etag: 'put' })) };
      }
      const objectMatch = /\/o\/([^/]+)(\/rewriteTo\/b\/docs-bucket\/o\/([^/]+))?$/.exec(u.pathname);
      const key = objectMatch ? decodeURIComponent(objectMatch[1]!) : '';
      if (init.method === 'POST' && objectMatch?.[3]) {
        store.set(decodeURIComponent(objectMatch[3]), store.get(key)!);
        return { status: 200, headers: {},
          body: Buffer.from(JSON.stringify({ done: true, resource: { etag: 'copy' } })) };
      }
      if (init.method === 'GET' && u.searchParams.get('alt') === 'media') {
        const body = store.get(key);
        return body
          ? { status: 200, body, headers: { etag: 'get' } }
          : { status: 404, body: Buffer.alloc(0), headers: {} };
      }
      if (init.method === 'GET') {
        const body = store.get(key);
        return body
          ? { status: 200, headers: {}, body: Buffer.from(JSON.stringify({
              etag: 'head', size: String(body.length), contentType: 'text/plain',
            })) }
          : { status: 404, body: Buffer.alloc(0), headers: {} };
      }
      if (init.method === 'DELETE') {
        store.delete(key);
        return { status: 204, body: Buffer.alloc(0), headers: {} };
      }
      return { status: 500, body: Buffer.alloc(0), headers: {} };
    }, noSleep);
    await expect(client.test()).resolves.toMatchObject({ container: 'docs-bucket' });
    await client.put('docs/a.txt', Buffer.from('hello'), 'text/plain');
    await client.put('docs/b.txt', Buffer.from('world!'), 'text/plain');
    expect((await client.listAll('')).map((o) => o.key)).toEqual(['docs/a.txt', 'docs/b.txt']);
    expect((await client.get('docs/a.txt')).body.toString()).toBe('hello');
    expect((await client.head('docs/b.txt'))?.size).toBe(6);
    await client.copy('docs/a.txt', 'docs/c.txt');
    expect(store.get('docs/c.txt')?.toString()).toBe('hello');
    await client.remove('docs/c.txt');
    expect(store.has('docs/c.txt')).toBe(false);
    expect(tokenCalls).toBe(1); // cached until near expiry
  });

  it('a malformed GCS listing throws instead of reading as empty', () => {
    expect(() => parseGcsListPage(Buffer.from('<html>error</html>'))).toThrow();
  });

  it('parseGcsListPage reads pageToken pagination', () => {
    const page = parseGcsListPage(Buffer.from(JSON.stringify({
      items: [{ name: 'a', etag: 'x', size: '5' }], nextPageToken: 'next',
    })));
    expect(page.objects[0]).toMatchObject({ key: 'a', size: 5 });
    expect(page.nextPageToken).toBe('next');
  });
});

describe('WebDAV over mock HTTP', () => {
  it('test/list traversal/put/get/head/copy/delete round-trip, foreign hrefs dropped', async () => {
    const store = new Map<string, Buffer>([
      ['docs/a.txt', Buffer.from('hello')],
      ['docs/sub/b.txt', Buffer.from('world!')],
    ]);
    const dirs = new Set(['', 'docs', 'docs/sub']);
    const client = new WebDavClient(davCfg, { username: 'dav', password: 'pw' },
      async (url, init) => {
        expect(init.headers.authorization).toContain('Basic ');
        const u = new URL(url);
        const rel = decodeURIComponent(u.pathname.replace(/^\/dav\/docs\/?/, ''));
        if (init.method === 'PROPFIND') {
          const depth = init.headers.depth;
          const children = depth === '0' ? [] : [...dirs, ...store.keys()]
            .filter((k) => k !== rel
              && (rel === '' ? !k.includes('/') : k.startsWith(`${rel}/`)
                && !k.slice(rel.length + 1).includes('/')));
          const entry = (k: string) => {
            const isDir = dirs.has(k);
            const href = `/dav/docs${k ? `/${k}` : ''}${isDir ? '/' : ''}`;
            return `<D:response><D:href>${href}</D:href><D:propstat><D:prop>`
              + `<D:resourcetype>${isDir ? '<D:collection/>' : ''}</D:resourcetype>`
              + (isDir ? '' : `<D:getcontentlength>${store.get(k)!.length}</D:getcontentlength>`
                + `<D:getetag>"e-${k}"</D:getetag>`)
              + '</D:prop></D:propstat></D:response>';
          };
          const xml = '<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">'
            + entry(rel) + children.map(entry).join('')
            + '<D:response><D:href>https://evil.example.com/steal</D:href></D:response>'
            + '</D:multistatus>';
          return { status: 207, body: Buffer.from(xml), headers: {} };
        }
        if (init.method === 'MKCOL') {
          if (dirs.has(rel)) return { status: 405, body: Buffer.alloc(0), headers: {} };
          dirs.add(rel);
          return { status: 201, body: Buffer.alloc(0), headers: {} };
        }
        if (init.method === 'PUT') {
          store.set(rel, init.body ?? Buffer.alloc(0));
          return { status: 201, body: Buffer.alloc(0), headers: { etag: '"put"' } };
        }
        if (init.method === 'GET') {
          const body = store.get(rel);
          return body
            ? { status: 200, body, headers: { etag: '"get"' } }
            : { status: 404, body: Buffer.alloc(0), headers: {} };
        }
        if (init.method === 'HEAD') {
          const body = store.get(rel);
          return body
            ? { status: 200, body: Buffer.alloc(0),
                headers: { etag: '"head"', 'content-length': String(body.length) } }
            : { status: 404, body: Buffer.alloc(0), headers: {} };
        }
        if (init.method === 'COPY') {
          const dest = decodeURIComponent(new URL(init.headers.destination!)
            .pathname.replace(/^\/dav\/docs\//, ''));
          store.set(dest, store.get(rel)!);
          return { status: 201, body: Buffer.alloc(0), headers: {} };
        }
        if (init.method === 'DELETE') {
          store.delete(rel);
          return { status: 204, body: Buffer.alloc(0), headers: {} };
        }
        return { status: 500, body: Buffer.alloc(0), headers: {} };
      }, noSleep);
    await expect(client.test()).resolves.toMatchObject({ container: '/dav/docs' });
    expect((await client.listAll('')).map((o) => o.key))
      .toEqual(['docs/a.txt', 'docs/sub/b.txt']);
    await client.put('new/c.txt', Buffer.from('new!'));
    expect(store.get('new/c.txt')?.toString()).toBe('new!');
    expect((await client.get('docs/a.txt')).body.toString()).toBe('hello');
    expect((await client.head('docs/sub/b.txt'))?.size).toBe(6);
    await client.copy('docs/a.txt', 'docs/copy.txt');
    expect(store.get('docs/copy.txt')?.toString()).toBe('hello');
    await client.remove('docs/copy.txt');
    expect(store.has('docs/copy.txt')).toBe(false);
  });

  it('parsePropfind drops hrefs outside the collection', () => {
    const entries = parsePropfind(
      '<D:multistatus xmlns:D="DAV:">'
      + '<D:response><D:href>/dav/docs/</D:href><D:propstat><D:prop>'
      + '<D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>'
      + '<D:response><D:href>https://evil.example.com/x</D:href></D:response>'
      + '<D:response><D:href>/dav/docs/../secret</D:href></D:response>'
      + '</D:multistatus>', davCfg.baseUrl);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.isCollection).toBe(true);
  });
});

/* Minimal scripted FTP server behind the socket factory. */
class FakeFtpSocket implements FtpSocket {
  private handlers: Record<string, ((arg: never) => void)[]> = {};
  on(event: 'data' | 'error' | 'close', cb: (arg: never) => void): void {
    (this.handlers[event] ??= []).push(cb);
  }
  emit(event: 'data' | 'error' | 'close', arg?: Buffer): void {
    for (const cb of this.handlers[event] ?? []) cb(arg as never);
  }
  write(_data: Buffer | string): void { /* replaced by the server */ }
  end(): void { this.emit('close'); }
  destroy(): void { this.emit('close'); }
  setTimeout(): void { /* no-op */ }
}

function fakeFtpServer() {
  const files = new Map<string, Buffer>([
    ['/docs/a.txt', Buffer.from('hello')],
    ['/docs/sub/b.txt', Buffer.from('world!')],
  ]);
  const dirs = new Set(['/docs', '/docs/sub']);
  let dataSocket: FakeFtpSocket | null = null;
  let storing: string | null = null;
  const connect = async (input: { port: number }): Promise<FtpSocket> => {
    const socket = new FakeFtpSocket();
    if (input.port === 40001) {
      dataSocket = socket;
      socket.write = (data) => {
        if (storing) {
          files.set(storing, Buffer.concat([
            files.get(storing) ?? Buffer.alloc(0),
            Buffer.isBuffer(data) ? data : Buffer.from(data),
          ]));
        }
      };
      return socket;
    }
    const reply = (line: string) => {
      queueMicrotask(() => socket.emit('data', Buffer.from(`${line}\r\n`)));
    };
    queueMicrotask(() => socket.emit('data', Buffer.from('220 fake ftp\r\n')));
    socket.write = (data) => {
      const line = data.toString().trim();
      const [verb, ...rest] = line.split(' ');
      const arg = rest.join(' ');
      switch (verb) {
        case 'AUTH': reply('234 proceed'); break;
        case 'PBSZ': case 'PROT': case 'TYPE': reply('200 ok'); break;
        case 'USER': reply('331 password required'); break;
        case 'PASS': reply(arg === 'pw' ? '230 logged in' : '530 denied'); break;
        case 'FEAT':
          queueMicrotask(() => socket.emit('data',
            Buffer.from('211-Features:\r\n MLST type*;size*;modify*;\r\n211 End\r\n')));
          break;
        case 'PWD': reply('257 "/"'); break;
        case 'EPSV': reply('229 Entering Extended Passive Mode (|||40001|)'); break;
        case 'MLSD': {
          reply('150 opening');
          const children = [...dirs, ...files.keys()]
            .filter((k) => k !== arg && k.startsWith(`${arg}/`)
              && !k.slice(arg.length + 1).includes('/'));
          const listing = children.map((k) => {
            const name = k.slice(arg.length + 1);
            return dirs.has(k)
              ? `type=dir;modify=20261227000000; ${name}`
              : `type=file;size=${files.get(k)!.length};modify=20261227000000; ${name}`;
          }).join('\r\n') + '\r\n';
          queueMicrotask(() => {
            dataSocket?.emit('data', Buffer.from(listing));
            dataSocket?.emit('close');
            reply('226 done');
          });
          break;
        }
        case 'STOR':
          storing = arg;
          files.set(arg, Buffer.alloc(0));
          reply('150 opening');
          break;
        case 'RETR': {
          reply('150 opening');
          queueMicrotask(() => {
            dataSocket?.emit('data', files.get(arg) ?? Buffer.alloc(0));
            dataSocket?.emit('close');
            reply('226 done');
          });
          break;
        }
        case 'SIZE': {
          const body = files.get(arg);
          reply(body ? `213 ${body.length}` : '550 missing');
          break;
        }
        case 'MDTM': reply(files.has(arg) ? '213 20261227000000' : '550 missing'); break;
        case 'MKD':
          if (dirs.has(arg)) reply('550 exists');
          else { dirs.add(arg); reply('257 created'); }
          break;
        case 'DELE':
          files.delete(arg);
          reply('250 deleted');
          break;
        case 'QUIT': reply('221 bye'); break;
        default: reply('500 unknown');
      }
      if (verb === 'STOR') {
        const originalEnd = dataSocket?.end.bind(dataSocket);
        if (dataSocket && originalEnd) {
          dataSocket.end = () => {
            storing = null;
            originalEnd();
            reply('226 done');
          };
        }
      }
    };
    return socket;
  };
  const upgrade = async (socket: FtpSocket): Promise<FtpSocket> => socket;
  return { files, connect, upgrade };
}

describe('FTP over a scripted socket server', () => {
  it('test/list traversal/put/get/head/copy/delete round-trip', async () => {
    const server = fakeFtpServer();
    const client = new FtpClient(ftpCfg, { password: 'pw' },
      server.connect, server.upgrade, noSleep);
    await expect(client.test()).resolves.toMatchObject({ container: '/docs' });
    expect((await client.listAll('')).map((o) => o.key)).toEqual(['a.txt', 'sub/b.txt']);
    await client.put('new/c.txt', Buffer.from('new!'));
    expect(server.files.get('/docs/new/c.txt')?.toString()).toBe('new!');
    expect((await client.get('a.txt')).body.toString()).toBe('hello');
    expect((await client.head('sub/b.txt'))?.size).toBe(6);
    expect(await client.head('missing.txt')).toBeNull();
    await client.copy('a.txt', 'copy.txt');
    expect(server.files.get('/docs/copy.txt')?.toString()).toBe('hello');
    await client.remove('copy.txt');
    expect(server.files.has('/docs/copy.txt')).toBe(false);
  });

  it('parseMlsd and parseFtpList read both listing forms', () => {
    expect(parseMlsd('type=file;size=5;modify=20261227; a.txt\r\ntype=dir; sub\r\n'))
      .toEqual([
        { name: 'a.txt', isDir: false, size: 5, modified: '20261227' },
        { name: 'sub', isDir: true, size: 0, modified: null },
      ]);
    expect(parseFtpList(
      '-rw-r--r-- 1 owner group 5 Dec 27 00:00 a.txt\r\ndrwxr-xr-x 2 owner group 4096 Dec 27 00:00 sub\r\n'))
      .toEqual([
        { name: 'a.txt', isDir: false, size: 5, modified: null },
        { name: 'sub', isDir: true, size: 4096, modified: null },
      ]);
  });
});

describe('SFTP SSH primitives', () => {
  it('wire encoding round-trips strings and mpints', () => {
    const reader = new SshReader(Buffer.concat([
      sshString('ssh-ed25519'), sshMpint(Buffer.from([0x80, 0x01])),
      sshMpint(Buffer.from([0x00, 0x7f])),
    ]));
    expect(reader.text()).toBe('ssh-ed25519');
    expect(reader.string()).toEqual(Buffer.from([0x00, 0x80, 0x01]));
    expect(reader.string()).toEqual(Buffer.from([0x7f]));
  });

  it('host-key fingerprint pinning matches OpenSSH and hex forms', () => {
    const blob = Buffer.concat([sshString('ssh-ed25519'), sshString(Buffer.alloc(32, 9))]);
    const fingerprint = sshFingerprint(blob);
    expect(fingerprintMatches(blob, `SHA256:${fingerprint}`)).toBe(true);
    expect(fingerprintMatches(blob, fingerprint)).toBe(true);
    const other = Buffer.concat([sshString('ssh-ed25519'), sshString(Buffer.alloc(32, 8))]);
    expect(fingerprintMatches(other, fingerprint)).toBe(false);
  });

  it('parses an unencrypted OpenSSH ed25519 private key and signs with it', () => {
    const pair = generateKeyPairSync('ed25519');
    const jwk = pair.privateKey.export({ format: 'jwk' });
    const pub = Buffer.from(jwk.x ?? '', 'base64url');
    const seed = Buffer.from(jwk.d ?? '', 'base64url');
    const check = 0x01020304;
    const privSection = Buffer.concat([
      sshUint32(check), sshUint32(check), sshString('ssh-ed25519'),
      sshString(pub), sshString(Buffer.concat([seed, pub])),
      sshString('test@example'), Buffer.from([1, 2, 3, 4, 5, 6, 7]),
    ]);
    const blob = Buffer.concat([
      Buffer.from('openssh-key-v1\0', 'latin1'),
      sshString('none'), sshString('none'), sshString(''), sshUint32(1),
      sshString(Buffer.concat([sshString('ssh-ed25519'), sshString(pub)])),
      sshString(privSection),
    ]);
    const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\n'
      + blob.toString('base64').replace(/(.{70})/g, '$1\n')
      + '\n-----END OPENSSH PRIVATE KEY-----\n';
    const parsed = parseOpenSshPrivateKey(pem);
    expect(parsed?.asymmetricKeyType).toBe('ed25519');
    const data = Buffer.alloc(32, 7);
    const sig = cryptoSign(null, data, parsed!);
    const sigBlob = Buffer.concat([sshString('ssh-ed25519'), sshString(sig)]);
    const hostBlob = Buffer.concat([sshString('ssh-ed25519'), sshString(pub)]);
    expect(verifyHostSignature(hostBlob, data, sigBlob)).toBe(true);
    expect(parseOpenSshPrivateKey('-----BEGIN PRIVATE KEY-----\nx')).toBeNull();
  });

  it('verifies an ed25519 host-key signature and refuses a forged one', () => {
    const pair = generateKeyPairSync('ed25519');
    const jwk = pair.publicKey.export({ format: 'jwk' });
    const blob = Buffer.concat([
      sshString('ssh-ed25519'), sshString(Buffer.from(jwk.x ?? '', 'base64url')),
    ]);
    const hash = Buffer.alloc(32, 5);
    const signature = cryptoSign(null, hash, pair.privateKey);
    const sigBlob = Buffer.concat([sshString('ssh-ed25519'), sshString(signature)]);
    expect(verifyHostSignature(blob, hash, sigBlob)).toBe(true);
    expect(verifyHostSignature(blob, Buffer.alloc(32, 6), sigBlob)).toBe(false);
  });
});

describe('migration + surfaces (12733)', () => {
  it('mirror is identical, driver vocabulary widened, every template resolves', () => {
    expect(migration).toBe(mirror);
    expect(migration).toContain(
      "CHECK (driver IN ('local', 's3', 'azure', 'gcs', 'webdav', 'ftp', 'sftp'))");
    for (const key of ['s3_storage', 'azure_blob_storage', 'gcs_storage',
      'webdav_storage', 'ftp_storage', 'sftp_storage']) {
      expect(migration).toContain(`'${key}'`);
    }
    expect(migration).not.toContain('DROP TRIGGER');
    expect(migration).not.toContain('CREATE TABLE');
  });

  it('Web, Mobile and Report Center name the same drivers', () => {
    const web = readFileSync(join(root, 'apps', 'web', 'src', 'pages', 'settings',
      'IntegrationFramework.tsx'), 'utf8');
    const report = readFileSync(join(root, 'apps', 'web', 'src', 'pages',
      'ReportCenter.tsx'), 'utf8');
    const mobile = readFileSync(join(root, 'apps', 'connectmobile', 'src',
      'settings.ts'), 'utf8');
    for (const provider of ['azure-blob', 'google-cloud-storage', 'webdav', 'ftp', 'sftp']) {
      expect(web).toContain(provider);
      expect(report).toContain(provider);
    }
    for (const key of ['azure', 'gcs', 'webdav', 'ftp', 'sftp']) {
      expect(mobile).toContain(`key: '${key}'`);
    }
    const openapi = readFileSync(join(root, 'contracts', 'openapi.yaml'), 'utf8');
    expect(openapi).toContain('enum: [local, s3, azure, gcs, webdav, ftp, sftp]');
  });
});
