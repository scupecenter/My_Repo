import { describe, expect, it } from 'vitest';
import {
  ASK_EXTENSIONS_DEFAULTS, compareItems, convertProposal, glossaryMatches, multiStepPlan,
  normalizeExtensions, reportFromChat, researchPlan,
} from '../src/ask/ask-extensions';

describe('Ask extensions (3240, off by default)', () => {
  it('defaults are all off; normalize merges partial stored objects', () => {
    const e = normalizeExtensions(undefined);
    expect(e).toEqual(ASK_EXTENSIONS_DEFAULTS);
    expect(Object.values(e).every((s) => s.enabled === false)).toBe(true);
    expect(normalizeExtensions({ compare: { enabled: true } }).compare.max_items).toBe(4);
  });
  it('Arabic telecom glossary matches EN terms and Arabic terms, custom terms win', () => {
    const e = normalizeExtensions({ glossary: { enabled: true, custom_terms: [{ term: 'VSWR', ar: 'مخصص', en: 'custom' }] } });
    const m = glossaryMatches(e, 'VSWR عالٍ في الموقع مع fiber');
    expect(m.find((x) => x.term === 'VSWR')?.en).toBe('custom');
    expect(m.map((x) => x.term)).toContain('الموقع');
    expect(m.map((x) => x.term)).toContain('fiber');
    expect(glossaryMatches(e, 'nothing here')).toEqual([]);
  });
  it('multi-step and research plans are capped and ordered', () => {
    expect(multiStepPlan('count sites then list overdue ثم check digest', 5)).toEqual(['count sites', 'list overdue', 'check digest']);
    expect(multiStepPlan('one question', 5)).toEqual(['one question']);
    expect(researchPlan('site delay', 3, 'en')).toHaveLength(3);
    expect(researchPlan('تأخير الموقع', 2, 'ar')[1]).toContain('الحقائق');
  });
  it('compare flags differing fields; report and convert carry sources', () => {
    const c = compareItems([{ label: 'A', fields: { x: 1, y: 'a' } }, { label: 'B', fields: { x: 2 } }]);
    expect(c.labels).toEqual(['A', 'B']);
    expect(c.rows.find((r) => r.field === 'x')).toMatchObject({ values: ['1', '2'], differs: true });
    const md = reportFromChat({ question: 'q', answer: 'a', format: 'markdown', sources: [{ entity: 'site', id: '1', display: 'S', href: '/sites/1' }] });
    expect(md).toContain('# q'); expect(md).toContain('[S](/sites/1)');
    const p = convertProposal({ target: 'decision', question: 'Approve?', answer: 'yes', sources: [] });
    expect(p).toMatchObject({ target: 'decision', status: 'draft', requires_confirmation: true });
  });
});
