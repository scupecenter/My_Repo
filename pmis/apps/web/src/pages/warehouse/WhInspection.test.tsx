import { describe, expect, it } from 'vitest';
import en from '../../i18n/en.json';
import ar from '../../i18n/ar.json';

/** Warehouse receipt inspection: every text key exists in English and Arabic. */
describe('inspection i18n', () => {
  it('has the same keys in EN and AR', () => {
    const k = (o: unknown) => Object.keys((o as Record<string, Record<string, string>>).whInspection!).sort();
    expect(k(ar)).toEqual(k(en));
  });
});
