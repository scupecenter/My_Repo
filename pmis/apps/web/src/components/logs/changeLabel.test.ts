import { describe, expect, it } from 'vitest';
import { changeLabel } from './bits';

/** LH-17: a link added or removed shows as "Link" in every History list; any other change keeps its field label. */
describe('changeLabel', () => {
  const base = { field: 'link', field_label_en: 'link', field_label_ar: 'link' };
  it('names a link event', () => {
    expect(changeLabel({ ...base, action: 'record_link_added' }, false, 'Link')).toBe('Link');
    expect(changeLabel({ ...base, action: 'record_link_removed' }, true, 'رابط')).toBe('رابط');
  });
  it('keeps the label of an ordinary field, even one named link', () => {
    expect(changeLabel({ field: 'status', field_label_en: 'Status', field_label_ar: 'الحالة', action: 'register_update' }, true, 'Link')).toBe('الحالة');
    expect(changeLabel({ ...base, action: 'register_update' }, false, 'Link')).toBe('link');
  });
});
