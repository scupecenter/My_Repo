import { describe, expect, it } from 'vitest';
import { checklistHtml, parseChecklistItems } from './checklistHtml';

describe('N-067 checklist as a form file', () => {
  it('reads one item per line and drops blanks and list marks', () => {
    expect(parseChecklistItems('- Permit\n\n * Helmet \n[ ] Harness\n\u2610 Radio\nPlain')).toEqual(['Permit', 'Helmet', 'Harness', 'Radio', 'Plain']);
  });
  it('writes every item with a box, escapes markup and keeps the site placeholders', () => {
    const html = checklistHtml('Visit <1>', ['Tools & ladder', '"Lock"'], { rtl: true });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('Visit &lt;1&gt;');
    expect(html).toContain('Tools &amp; ladder');
    expect(html).toContain('&quot;Lock&quot;');
    expect(html).toContain('{{site_code}}');
    expect((html.match(/&#9744;/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/<script/i);
  });
  it('labels the site and the signature line in Arabic for the right-to-left layout and in English otherwise', () => {
    const ar = checklistHtml('t', ['a'], { rtl: true });
    expect(ar).toContain('الموقع');
    expect(ar).toContain('الاسم والتوقيع');
    expect(ar).not.toContain('Name and signature');
    const en = checklistHtml('t', ['a']);
    expect(en).toContain('Name and signature');
    expect(en).not.toContain('الموقع');
  });
});
