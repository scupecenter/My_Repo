import { describe, expect, it } from 'vitest';
import { compareVersions, normaliseRemoteCatalog, remoteCatalogFingerprint } from '../src/settings/marketplace-remote';

describe('marketplace remote catalog (package 41)', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBeLessThan(0);
  });
  it('normalises a paginated catalog and flags updates', () => {
    const page = normaliseRemoteCatalog({
      items: [
        { key: 'pack_a', version: '2.0.0', name_en: 'A', download_url: 'https://cdn.example.com/a.json', checksum_sha256: 'a'.repeat(64) },
        { key: 'pack_b', version: '1.0.0', name_en: 'B', download_url: 'https://cdn.example.com/b.json' },
        { key: 'bad', version: 'x', download_url: 'http://insecure.example.com/x.json' },
      ],
      next_cursor: 'cur2',
    }, { pack_a: '1.0.0', pack_b: '1.0.0' });
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({ key: 'pack_a', installed_version: '1.0.0', update_available: true });
    expect(page.items[1]).toMatchObject({ key: 'pack_b', update_available: false });
    expect(page.next_cursor).toBe('cur2');
  });
  it('fingerprint binds url and secret presence, never the secret', () => {
    const a = remoteCatalogFingerprint('https://cdn.example.com/cat', true);
    expect(a).toBe(remoteCatalogFingerprint('https://cdn.example.com/cat', true));
    expect(a).not.toBe(remoteCatalogFingerprint('https://cdn.example.com/cat', false));
    expect(a).not.toContain('secret');
  });
});
