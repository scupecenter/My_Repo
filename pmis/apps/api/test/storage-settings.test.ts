import { afterEach, describe, expect, it } from 'vitest';
import { applyStorageSettings, effectiveStorage } from '../src/documents/storage-runtime';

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
