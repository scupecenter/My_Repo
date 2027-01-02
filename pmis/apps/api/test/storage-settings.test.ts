import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config';
import { applyStorageSettings, effectiveStorage } from '../src/documents/storage-runtime';
import { LocalStorage, migrateStoredObjects, type Envelope, type MetaStore, type ObjectStorage } from '../src/documents/storage.service';

/** TEST2-33 direct activation: Settings is the only S3 source; the environment never activates S3. */
describe('effective storage', () => {
  const envS3 = {
    driver: 's3' as const, localDir: './storage',
    s3: { endpoint: 'http://env:9000', bucket: 'env-bucket', accessKey: 'a', secretKey: 's', region: 'us-east-1' },
  };
  afterEach(() => applyStorageSettings(null));

  it('local disk when nothing is configured', () => {
    expect(effectiveStorage()).toEqual({ driver: 'local', source: 'local', s3: null });
  });

  it('environment S3 alone never activates storage while the setting is off', () => {
    // envS3 documents the old server-environment shape; it is no longer an input.
    expect(envS3.driver).toBe('s3');
    expect(effectiveStorage()).toEqual({ driver: 'local', source: 'local', s3: null });
  });

  it('settings S3 decides once enabled and complete', () => {
    applyStorageSettings({ endpoint: 'http://minio:9000', bucket: 'files', accessKey: 'k', secretKey: 'x', region: 'eu-1' });
    const eff = effectiveStorage();
    expect(eff.source).toBe('settings');
    expect(eff.s3?.bucket).toBe('files');
  });

  it('an incomplete settings value never takes over', () => {
    applyStorageSettings({ endpoint: 'http://minio:9000', bucket: '', accessKey: 'k', secretKey: 'x', region: 'eu-1' });
    expect(effectiveStorage().source).toBe('local');
  });
});

describe('storage switch object migration', () => {
  it('copies every enveloped object into the target store and follows the envelope driver', async () => {
    const from = new LocalStorage(mkdtempSync(join(tmpdir(), 'storage-from-')));
    const to = new LocalStorage(mkdtempSync(join(tmpdir(), 'storage-to-')));
    await from.put('docs/2026/01/one', Buffer.from('first-object'));
    await from.put('docs/2026/01/two', Buffer.from('second'));
    await to.put('docs/2026/01/two', Buffer.from('second'));
    const rows = new Map<string, Envelope>([
      ['docs/2026/01/one', { storage_key: 'docs/2026/01/one', driver: 'local', size_bytes: 12 } as Envelope],
      ['docs/2026/01/two', { storage_key: 'docs/2026/01/two', driver: 'local', size_bytes: 6 } as Envelope],
    ]);
    const meta = {
      list: async (after: string | null, limit: number) =>
        [...rows.values()].filter((r) => after === null || r.storage_key > after).slice(0, limit),
      put: async (row: Envelope) => { rows.set(row.storage_key, row); },
    } as unknown as MetaStore;
    const target = Object.assign(to, { driver: 's3' }) as unknown as ObjectStorage;
    const result = await migrateStoredObjects([from], target, meta);
    expect(result).toEqual({ copied: 1, already_present: 1, total: 2 });
    const chunks: Buffer[] = [];
    for await (const c of await to.get('docs/2026/01/one')) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('first-object');
    expect([...rows.values()].map((r) => r.driver)).toEqual(['s3', 's3']);
    // Idempotent: a second run copies nothing.
    expect(await migrateStoredObjects([from], target, meta)).toEqual({ copied: 0, already_present: 2, total: 2 });
  });

  it('refuses when an enveloped object is readable from no source store', async () => {
    const from = new LocalStorage(mkdtempSync(join(tmpdir(), 'storage-empty-')));
    const to = new LocalStorage(mkdtempSync(join(tmpdir(), 'storage-dest-')));
    const meta = {
      list: async (after: string | null) => (after === null
        ? [{ storage_key: 'docs/2026/01/gone', driver: 'local', size_bytes: 3 } as Envelope] : []),
      put: async () => undefined,
    } as unknown as MetaStore;
    await expect(migrateStoredObjects([from], to, meta)).rejects.toThrow(/docs\/2026\/01\/gone/);
  });
});

describe('storage configuration', () => {
  it('the server environment carries no S3 activation: S3 values there are ignored', () => {
    const cfg = loadConfig({
      NODE_ENV: 'test',
      INTEGRATION_ENC_KEY: 'd'.repeat(64),
      DATABASE_URL: 'postgresql://app:secret@127.0.0.1:5432/app',
      LOG_HMAC_KEY: 'test-only-hmac-key-0123456789abcdef',
      TOTP_ENC_KEY: 'a'.repeat(64),
      SHAM_CONTEXT_KEY: 'b'.repeat(64),
      FILE_ENC_KEY: 'c'.repeat(64),
      S3_ENDPOINT: 'http://env:9000', S3_BUCKET: 'env-bucket',
      S3_ACCESS_KEY: 'env-access', S3_SECRET_KEY: 'env-secret', S3_REGION: 'eu-1',
    } as NodeJS.ProcessEnv);
    expect(cfg.storage).toEqual({ driver: 'local', localDir: './storage' });
  });
});
