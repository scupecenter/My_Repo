import { describe, expect, it } from 'vitest';
import { fieldHint } from './fieldHint';

describe('fieldHint', () => {
  const fe = { enabled: true, items: { 'procurement.po_number': { en: 'The PO number', ar: 'رقم أمر الشراء' }, 'issues.title': { en: 'Short title' } } };
  it('answers in the reader language, with English as the fallback', () => {
    expect(fieldHint(fe, 'procurement', 'po_number', 'en')).toBe('The PO number');
    expect(fieldHint(fe, 'procurement', 'po_number', 'ar')).toBe('رقم أمر الشراء');
    expect(fieldHint(fe, 'issues', 'title', 'ar')).toBe('Short title');
  });
  it('is empty when there is none or the switch is off', () => {
    expect(fieldHint(fe, 'issues', 'other', 'en')).toBe('');
    expect(fieldHint({ ...fe, enabled: false }, 'issues', 'title', 'en')).toBe('');
    expect(fieldHint(undefined, 'issues', 'title', 'en')).toBe('');
  });
});
