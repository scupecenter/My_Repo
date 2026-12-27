import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';
import { templateById } from '../src/integrations/framework/activation';
import {
  AzureBlobClient, GcsClient, WebDavClient, azureStringToSign,
  gcsServiceAccountJwt, parsePropfind,
} from '../src/integrations/storage/storage-clients-50';
import { parseStorageConfig, parseStorageSecret } from '../src/integrations/storage/storage-connector';

/** Packages 50 (Azure/GCS/WebDAV) and 59 (FTP/FTPS), migration 12733. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '12733_storage_connectors_50_59', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '12733_storage_connectors_50_59.sql'), 'utf8');

describe('catalogue (point 1)', () => {
  it('azure/gcs/webdav/ftp templates exist in both catalogues, SFTP nowhere in 50', () => {
    for (const key of ['azure_blob', 'gcs_storage', 'webdav_storage', 'ftp_storage']) {
      const t = connectorTemplate(key)!;
      expect(t, key).not.toBeNull();
      expect(t.smoke_checks).toContain('bucket_access');
      expect(JSON.stringify(t.config_defaults).toLowerCase()).not.toContain('secret');
    }
    expect(templateById('azure-blob')!.provider).toBe('azure-blob');
    expect(templateById('gcs-storage')!.provider).toBe('gcs');
    expect(templateById('webdav-storage')!.provider).toBe('webdav');
    expect(templateById('ftp-storage')!.provider).toBe('ftps');
    const fifty = ['azure_blob', 'gcs_storage', 'webdav_storage']
      .map((k) => JSON.stringify(connectorTemplate(k)).toLowerCase()).join(' ');
    expect(fifty).not.toContain('sftp');
  });

  it('config + secret parsing per template', () => {
    expect('config' in parseStorageConfig({
      template_key: 'azure_blob', base_url: 'https://acct.blob.core.windows.net',
      account: 'acct', container: 'docs',
    })).toBe(true);
    expect('error' in parseStorageConfig({
      template_key: 'azure_blob', base_url: 'http://acct.blob.core.windows.net',
      account: 'acct', container: 'docs',
    })).toBe(true);
    expect('config' in parseStorageConfig({
      template_key: 'gcs_storage', bucket: 'docs-bucket', project: 'my-project-1',
    })).toBe(true);
    expect('config' in parseStorageConfig({
      template_key: 'webdav_storage', base_url: 'https://dav.example.com',
    })).toBe(true);
    expect('config' in parseStorageConfig({
      template_key: 'ftp_storage', host: 'ftp.example.com',
    })).toBe(true);
    expect(parseStorageSecret('azure_blob', JSON.stringify({ account_key: 'k' })))
      .toEqual({ account_key: 'k' });
    expect(parseStorageSecret('gcs_storage', JSON.stringify({ client_email: 'a@b' }))).toBeNull();
    expect(parseStorageSecret('webdav_storage', 'plain')).toBeNull();
  });
});

describe('Azure Blob mock HTTP (points 6-7)', () => {
  const cfg = {
    account: 'acct', container: 'docs',
    endpoint: 'https://acct.blob.core.windows.net', prefix: '',
  };
  const credential = { accountKey: Buffer.from('test-key-material-32-bytes-long!!').toString('base64') };

  it('string-to-sign has the SharedKey shape and no secret', () => {
    const sts = azureStringToSign({
      method: 'HEAD', contentLength: 0, contentType: '', date: 'Sun, 27 Dec 2026 00:00:00 GMT',
      account: 'acct', resource: '/docs', query: [['restype', 'container']],
      msHeaders: { 'x-ms-date': 'Sun, 27 Dec 2026 00:00:00 GMT', 'x-ms-version': '2023-11-03' },
    });
    expect(sts.startsWith('HEAD\n')).toBe(true);
    expect(sts).toContain('x-ms-date:Sun, 27 Dec 2026 00:00:00 GMT\n');
    expect(sts.endsWith('/acct/docs\nrestype:container')).toBe(true);
    expect(sts).not.toContain(credential.accountKey);
  });

  it('listAll follows NextMarker pagination', async () => {
    let calls = 0;
    const client = new AzureBlobClient(cfg, credential, async () => {
      calls += 1;
      const body = calls === 1
        ? '<EnumerationResults><Blobs><Blob><Name>a</Name><Properties><Etag>"e1"</Etag>'
          + '<Content-Length>3</Content-Length></Properties></Blob></Blobs>'
          + '<NextMarker>marker-1</NextMarker></EnumerationResults>'
        : '<EnumerationResults><Blobs><Blob><Name>b</Name><Properties><Etag>"e2"</Etag>'
          + '<Content-Length>4</Content-Length></Properties></Blob></Blobs>'
          + '<NextMarker></NextMarker></EnumerationResults>';
      return { status: 200, body: Buffer.from(body), headers: {} };
    }, async () => undefined);
    const objects = await client.listAll('');
    expect(objects.map((o) => o.key)).toEqual(['a', 'b']);
    expect(calls).toBe(2);
  });
});

describe('GCS mock HTTP (points 6-7)', () => {
  it('service-account JWT is RS256-shaped and carries no private key text', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwt = gcsServiceAccountJwt(
      { clientEmail: 'svc@project.iam.gserviceaccount.com', privateKey: pem },
      new Date('2026-12-27T00:00:00Z'));
    const [header, claims] = jwt.split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString()).iss)
      .toBe('svc@project.iam.gserviceaccount.com');
    expect(jwt).not.toContain('PRIVATE KEY');
  });

  it('listAll follows nextPageToken after the token exchange', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    let listCalls = 0;
    const client = new GcsClient(
      { bucket: 'docs-bucket', project: 'my-project-1', prefix: '' },
      { clientEmail: 'svc@project.iam.gserviceaccount.com', privateKey: pem },
      async (url) => {
        if (url.includes('oauth2.googleapis.com')) {
          return { status: 200, body: Buffer.from(JSON.stringify({ access_token: 'tok', expires_in: 3600 })), headers: {} };
        }
        listCalls += 1;
        const body = listCalls === 1
          ? { items: [{ name: 'a', etag: 'e1', size: '3' }], nextPageToken: 'p2' }
          : { items: [{ name: 'b', etag: 'e2', size: '4' }] };
        return { status: 200, body: Buffer.from(JSON.stringify(body)), headers: {} };
      }, async () => undefined);
    const objects = await client.listAll('');
    expect(objects.map((o) => o.key)).toEqual(['a', 'b']);
    expect(listCalls).toBe(2);
  });
});

describe('WebDAV mock HTTP (points 6-7)', () => {
  it('parsePropfind reads collections, sizes and etags', () => {
    const entries = parsePropfind(
      '<multistatus xmlns="DAV:">'
      + '<response><href>/dav/docs/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response>'
      + '<response><href>/dav/docs/a.txt</href><propstat><prop><getcontentlength>5</getcontentlength>'
      + '<getetag>"x"</getetag><resourcetype/></prop></propstat></response></multistatus>');
    expect(entries).toHaveLength(2);
    expect(entries[0]!.collection).toBe(true);
    expect(entries[1]).toMatchObject({ size: 5, etag: 'x', collection: false });
  });

  it('listAll recurses into sub-collections', async () => {
    const client = new WebDavClient(
      { baseUrl: 'https://dav.example.com', rootPath: 'dav', prefix: '' },
      { username: 'u', password: 'p' },
      async (url) => {
        const body = url.endsWith('/dav')
          ? '<multistatus xmlns="DAV:"><response><href>/dav/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response>'
            + '<response><href>/dav/sub/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response></multistatus>'
          : '<multistatus xmlns="DAV:"><response><href>/dav/sub/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response>'
            + '<response><href>/dav/sub/a.txt</href><propstat><prop><getcontentlength>5</getcontentlength><resourcetype/></prop></propstat></response></multistatus>';
        return { status: 207, body: Buffer.from(body), headers: {} };
      }, async () => undefined);
    const objects = await client.listAll('');
    expect(objects.map((o) => o.key)).toEqual(['sub/a.txt']);
  });
});

describe('migration 12733 (points 5, 8)', () => {
  it('mirror identical, all storage templates in the resolution door', () => {
    expect(migration).toBe(mirror);
    for (const key of ['s3_storage', 'azure_blob', 'gcs_storage', 'webdav_storage', 'ftp_storage']) {
      expect(migration).toContain(key);
    }
    expect(migration).not.toContain('DROP TRIGGER');
    expect(migration).not.toContain('CREATE TABLE');
  });

  it('FTP client refuses plain FTP by construction (explicit TLS only)', () => {
    const src = readFileSync(
      join(root, 'apps', 'api', 'src', 'integrations', 'storage', 'ftp-client.ts'), 'utf8');
    expect(src).toContain('AUTH TLS');
    expect(src).toContain('PROT P');
    expect(src).toContain('isBlockedAddress');
  });
});
