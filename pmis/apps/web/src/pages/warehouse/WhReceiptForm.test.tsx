import { describe, expect, it } from 'vitest';
import en from '../../i18n/en.json';
import ar from '../../i18n/ar.json';

/** Warehouse receipt form: every text key exists in English and Arabic. */
describe('receipt form i18n', () => {
  it('has the same keys in EN and AR', () => {
    const a = Object.keys((en as Record<string, Record<string, string>>).whReceipt!).sort();
    const b = Object.keys((ar as Record<string, Record<string, string>>).whReceipt!).sort();
    expect(b).toEqual(a);
  });
});
