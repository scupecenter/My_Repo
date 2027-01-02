import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';

/** ISDP-04: every Site Sign string exists in both languages, same keys. */
describe('siteSign i18n', () => {
  it('en/ar parity', () => {
    const e = (en as unknown as Record<string, Record<string, string>>).siteSign!;
    const a = (ar as unknown as Record<string, Record<string, string>>).siteSign!;
    expect(Object.keys(e).sort()).toEqual(Object.keys(a).sort());
    expect(Object.keys(e).length).toBeGreaterThan(40);
  });
});
