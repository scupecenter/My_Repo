import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectorTemplate, evaluateSmokeGate } from '../src/integrations/framework/connector-templates';
import { templateById } from '../src/integrations/framework/activation';
import { S3Client, S3Error, parseListPage, signS3Request, uriEncode } from '../src/integrations/storage/s3-client';
import {
  applyFieldMap, configFingerprint, conflictVerdict, parseS3Config, parseS3Secret,
  quarantineKey, storageGateVerdict,
} from '../src/integrations/storage/storage-connector';

/** Package 27 (12732): S3 / MinIO under the central framework. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '202701021553_storage_connector_s3', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021553_storage_connector_s3.sql'), 'utf8');

const cfg = {
  endpoint: 'https://minio.example.com', bucket: 'docs-bucket', region: 'us-east-1',
  variant: 'minio' as const, prefix: '', pathStyle: true,
  conflictPolicy: 'manual' as const, inboundEnabled: true, documentStore: true,
};
const credential = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'test-secret-value' };

describe('catalogue (point 1)', () => {
  it('s3_storage template exists in both catalogues, OFF by default shape', () => {
    const t = connectorTemplate('s3_storage')!;
    expect(t).not.toBeNull();
    expect(t.provider).toBe('s3-minio');
    expect(t.deployment_modes).toEqual(['cloud', 'self_hosted']);
    expect(t.required_config).toEqual(['base_url', 'bucket', 'region']);
    expect(t.secret_fields).toEqual(['s3_credential']);
    expect(t.smoke_checks).toContain('bucket_access');
    expect(JSON.stringify(t.config_defaults).toLowerCase()).not.toContain('secret');
    const a = templateById('s3-storage')!;
    expect(a.provider).toBe('s3-minio');
    expect(a.requiredFields).toEqual(['base_url', 'bucket', 'region']);
  });

  it('smoke gate refuses a missing bucket_access check', () => {
    const t = connectorTemplate('s3_storage')!;
    const partial = t.smoke_checks.filter((n) => n !== 'bucket_access')
      .map((name) => ({ name, ok: true, detail: 'ok' }));
    expect(evaluateSmokeGate(t, partial).ok).toBe(false);
    const full = t.smoke_checks.map((name) => ({ name, ok: true, detail: 'ok' }));
    expect(evaluateSmokeGate(t, full).ok).toBe(true);
  });
});

describe('config + sealed secret (points 2-3)', () => {
  it('parses a valid config and refuses http / bad bucket', () => {
    const ok = parseS3Config({ base_url: 'https://minio.example.com/', bucket: 'docs-bucket', variant: 'minio' });
    expect('config' in ok && ok.config.pathStyle).toBe(true);
    expect('error' in parseS3Config({ base_url: 'http://minio.example.com', bucket: 'docs-bucket' })).toBe(true);
    expect('error' in parseS3Config({ base_url: 'https://x.example.com', bucket: 'Bad_Bucket' })).toBe(true);
  });

  it('secret envelope is one JSON credential, never echoed by parsers', () => {
    expect(parseS3Secret(JSON.stringify({
      access_key_id: 'AK', secret_access_key: 'SK',
    }))).toEqual({ accessKeyId: 'AK', secretAccessKey: 'SK' });
    expect(parseS3Secret('plain-secret')).toBeNull();
    expect(parseS3Secret(null)).toBeNull();
  });

  it('no S3 environment variables remain in config', () => {
    const config = readFileSync(join(root, 'apps', 'api', 'src', 'config', 'config.ts'), 'utf8');
    expect(config).not.toContain('S3_ENDPOINT');
    expect(config).not.toContain('S3_SECRET_KEY');
    expect(config).not.toContain('S3_ACCESS_KEY');
  });
});

describe('fingerprint + freshness gate (point 4)', () => {
  const config = { template_key: 's3_storage', bucket: 'docs-bucket' };
  const base = {
    enabled: true, smokeStatus: 'passed', smokeAt: new Date().toISOString(),
    smokeConfigHash: configFingerprint(config), config,
  };
  it('passes only enabled + passed + same fingerprint + fresh', () => {
    expect(storageGateVerdict(base).ok).toBe(true);
    expect(storageGateVerdict({ ...base, enabled: false }).ok).toBe(false);
    expect(storageGateVerdict({ ...base, smokeStatus: 'failed' }).ok).toBe(false);
    expect(storageGateVerdict({
      ...base, config: { ...config, bucket: 'other-bucket' },
    }).ok).toBe(false);
    expect(storageGateVerdict({
      ...base, smokeAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
    }).ok).toBe(false);
  });
});

describe('SigV4 signing (point 7)', () => {
  it('signs deterministically and never puts the secret in headers', () => {
    const signed = signS3Request({
      method: 'HEAD', host: 'minio.example.com', path: '/docs-bucket',
      payload: Buffer.alloc(0), region: 'us-east-1', credential,
      now: new Date('2026-12-27T00:00:00Z'),
    });
    expect(signed.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261227\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(JSON.stringify(signed.headers)).not.toContain('test-secret-value');
    const again = signS3Request({
      method: 'HEAD', host: 'minio.example.com', path: '/docs-bucket',
      payload: Buffer.alloc(0), region: 'us-east-1', credential,
      now: new Date('2026-12-27T00:00:00Z'),
    });
    expect(again.headers.Authorization).toBe(signed.headers.Authorization);
  });
});

describe('native client over mock HTTP (points 6-7)', () => {
  it('headBucket sends a signed HEAD to the bucket path', async () => {
    const seen: { url: string; method: string; auth: string }[] = [];
    const client = new S3Client(cfg, credential, async (url, init) => {
      seen.push({ url, method: init.method, auth: init.headers.Authorization ?? '' });
      return { status: 200, body: Buffer.alloc(0), headers: {} };
    }, async () => undefined);
    await expect(client.headBucket()).resolves.toEqual({ bucket: 'docs-bucket', region: 'us-east-1' });
    expect(seen[0]!.method).toBe('HEAD');
    expect(seen[0]!.url).toBe('https://minio.example.com/docs-bucket');
    expect(seen[0]!.auth).toContain('AWS4-HMAC-SHA256');
  });

  it('listAll follows continuation tokens past one page (no 100 cap)', async () => {
    const page = (keys: string[], truncated: boolean, token?: string) => Buffer.from(
      `<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key><ETag>"e-${k}"</ETag><Size>3</Size></Contents>`).join('')}`
      + `<IsTruncated>${truncated}</IsTruncated>${token ? `<NextContinuationToken>${token}</NextContinuationToken>` : ''}</ListBucketResult>`);
    let calls = 0;
    const client = new S3Client(cfg, credential, async () => {
      calls += 1;
      if (calls === 1) return { status: 200, body: page(['a', 'b'], true, 'tok-1'), headers: {} };
      if (calls === 2) return { status: 200, body: page(['c'], true, 'tok-2'), headers: {} };
      return { status: 200, body: page(['d'], false), headers: {} };
    }, async () => undefined);
    const objects = await client.listAll('');
    expect(objects.map((o) => o.key)).toEqual(['a', 'b', 'c', 'd']);
    expect(calls).toBe(3);
  });

  it('retries a 503 with backoff then succeeds; 403 is not retried', async () => {
    let calls = 0;
    const client = new S3Client(cfg, credential, async () => {
      calls += 1;
      return calls < 3
        ? { status: 503, body: Buffer.from('<Error><Code>SlowDown</Code></Error>'), headers: {} }
        : { status: 200, body: Buffer.alloc(0), headers: {} };
    }, async () => undefined);
    await client.headBucket();
    expect(calls).toBe(3);

    let denied = 0;
    const bad = new S3Client(cfg, credential, async () => {
      denied += 1;
      return { status: 403, body: Buffer.from('<Error><Code>AccessDenied</Code></Error>'), headers: {} };
    }, async () => undefined);
    await expect(bad.headBucket()).rejects.toBeInstanceOf(S3Error);
    expect(denied).toBe(1);
  });

  it('put carries a content checksum for idempotent retry', async () => {
    let headers: Record<string, string> = {};
    const client = new S3Client(cfg, credential, async (_url, init) => {
      headers = init.headers;
      return { status: 200, body: Buffer.alloc(0), headers: { etag: '"abc"' } };
    }, async () => undefined);
    const out = await client.put('docs/2026/file', Buffer.from('hello'));
    expect(out.etag).toBe('abc');
    expect(headers['x-amz-checksum-sha256']).toBeTruthy();
  });

  it('copy answering 200 with an embedded Error is a failed copy', async () => {
    const client = new S3Client(cfg, credential, async () => ({
      status: 200,
      body: Buffer.from('<Error><Code>NoSuchKey</Code></Error>'),
      headers: {},
    }), async () => undefined);
    await expect(client.copy('a', 'b')).rejects.toBeInstanceOf(S3Error);
  });

  it('a malformed listing never reads as an empty bucket', async () => {
    const client = new S3Client(cfg, credential, async () => ({
      status: 200, body: Buffer.from('<html>proxy error</html>'), headers: {},
    }), async () => undefined);
    await expect(client.listAll('')).rejects.toBeInstanceOf(S3Error);
  });

  it('uriEncode signs UTF-8 bytes and endpoint paths are refused', () => {
    expect(uriEncode('مستند', false)).toBe(
      Buffer.from('مستند', 'utf8').toString('hex').replace(/../g, (h) => `%${h.toUpperCase()}`));
    expect('error' in parseS3Config({
      base_url: 'https://minio.example.com/some/path', bucket: 'docs-bucket',
    })).toBe(true);
  });

  it('parseListPage decodes entities and etags', () => {
    const page = parseListPage(
      '<ListBucketResult><Contents><Key>a&amp;b</Key><ETag>"x"</ETag><Size>5</Size></Contents>'
      + '<IsTruncated>false</IsTruncated></ListBucketResult>');
    expect(page.objects[0]).toMatchObject({ key: 'a&b', etag: 'x', size: 5 });
  });
});

describe('field mapping + conflict policy (point 6)', () => {
  it('maps custom fields, reports unmapped, refuses prototype names', () => {
    const out = applyFieldMap(
      [{ source: 'object_key', target: 'key', required: true },
       { source: 'x-amz-meta-site', target: 'site_code' }],
      { object_key: 'a/b', 'x-amz-meta-site': 'TRP-1', extra: 1 });
    expect('values' in out && out.values).toEqual({ key: 'a/b', site_code: 'TRP-1' });
    expect('unmapped' in out && out.unmapped).toEqual(['extra']);
    expect('error' in applyFieldMap([{ source: '__proto__', target: 'x' }], {})).toBe(true);
    expect('error' in applyFieldMap(
      [{ source: 'object_key', target: 'key', required: true }], {})).toBe(true);
  });

  it('conflict verdicts follow the policy', () => {
    expect(conflictVerdict('manual', null, 'e1')).toBe('create');
    expect(conflictVerdict('manual', { etag: 'e1' }, 'e1')).toBe('unchanged');
    expect(conflictVerdict('manual', { etag: 'e1' }, 'e2')).toBe('conflict');
    expect(conflictVerdict('external_wins', { etag: 'e1' }, 'e2')).toBe('update');
    expect(conflictVerdict('local_wins', { etag: 'e1' }, 'e2')).toBe('skip');
  });

  it('quarantine key stays outside storage keys', () => {
    expect(quarantineKey('20261227-120000', 'docs/a')).toBe('.pre-reset-20261227-120000/docs/a');
  });
});

describe('migration (points 5, 8)', () => {
  it('mirror is identical, FK + FORCE RLS + outbox trigger, no dropped trigger', () => {
    expect(migration).toBe(mirror);
    expect(migration).toContain('REFERENCES public.intfw_connections (id) ON DELETE CASCADE');
    expect(migration).toContain('ALTER TABLE public.storage_connector_objects FORCE ROW LEVEL SECURITY');
    expect(migration).toContain('automation_event_outbox');
    expect(migration).not.toContain('DROP TRIGGER');
    expect(migration).not.toContain('CREATE TABLE IF NOT EXISTS public.intfw_connections');
  });

  it('data-reset quarantines through the storage client', () => {
    const svc = readFileSync(join(root, 'apps', 'api', 'src', 'settings', 'data-reset.service.ts'), 'utf8');
    expect(svc).toContain('storageConnector.quarantine');
    expect(svc).not.toContain('reset moves files on local disk only');
  });
});
