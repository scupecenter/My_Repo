import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { DOC_COLUMNS, docColumnLabelKey } from './document-columns';

/** WH-21 part 4: the one column source of the site Documents list and the Library Archive: every shared id has a label in both languages. */
describe('document-columns', () => {
  it('every shared column id resolves a label in English and Arabic', () => {
    for (const c of Object.values(DOC_COLUMNS)) {
      for (const lng of ['en', 'ar']) {
        const label = i18n.t(c.labelKey, { lng });
        expect(label, `${lng}:${c.labelKey}`).not.toBe(c.labelKey);
        expect(label.length).toBeGreaterThan(0);
      }
    }
    expect(new Set(Object.values(DOC_COLUMNS).map((c) => c.id)).size).toBe(Object.keys(DOC_COLUMNS).length);
  });
  it('view-only columns are not claimed by the shared source', () => {
    expect(docColumnLabelKey('status')).toBe('docs.col.status');
    expect(docColumnLabelKey('pick')).toBeNull();
    expect(docColumnLabelKey('region')).toBeNull();
  });
});
