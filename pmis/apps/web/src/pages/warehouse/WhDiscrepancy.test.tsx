import { describe, expect, it } from 'vitest';
import en from '../../i18n/en.json';
import ar from '../../i18n/ar.json';

/** Warehouse discrepancy reason codes: every text key exists in English and Arabic. */
describe('discrepancy i18n', () => {
  it('has the same keys in EN and AR', () => {
    const k = (o: unknown) => Object.keys((o as Record<string, Record<string, string>>).whDisc!).sort();
    expect(k(ar)).toEqual(k(en));
  });
});
