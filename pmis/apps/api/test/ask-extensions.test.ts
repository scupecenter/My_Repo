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

import {
  compareExport, glossaryExport, multiStepPlanDetailed, parseGlossaryImport, researchDossier,
} from '../src/ask/ask-extensions';

describe('Ask additions depth (11986)', () => {
  it('glossary covers CW/TE/HOTO/On-Air/grid_power/optical_fiber, synonyms, versioned export/import', () => {
    const e = normalizeExtensions({ glossary: { enabled: true, version: 3, custom_terms: [] } });
    const m = glossaryMatches(e, 'CW و TE قبل HOTO والموقع On-Air على grid_power و optical_fiber');
    expect(m.map((x) => x.term)).toEqual(expect.arrayContaining(['CW', 'TE', 'HOTO', 'On-Air', 'grid_power', 'optical_fiber']));
    expect(glossaryMatches(e, 'civil works done').map((x) => x.term)).toContain('CW');
    const exp = glossaryExport(e);
    expect(exp.version).toBe(3);
    expect(parseGlossaryImport(JSON.stringify(exp))).toHaveLength(exp.terms.length);
    expect(parseGlossaryImport('XYZ,مصطلح,term x')).toEqual([{ term: 'XYZ', ar: 'مصطلح', en: 'term x' }]);
  });
  it('multi-step plan classifies write steps as confirmation-required', () => {
    const plan = multiStepPlanDetailed('count sites then approve the plan ثم احذف السجل', 5);
    expect(plan.map((p) => p.kind)).toEqual(['read', 'write', 'write']);
    expect(plan[1]?.requires_confirmation).toBe(true);
    expect(multiStepPlanDetailed('approve x', 5, false)[0]?.requires_confirmation).toBe(false);
  });
  it('compare gives cited deltas, reasons and markdown export', () => {
    const items = [
      { label: 'P1', entity: 'project', id: '1', href: '/projects/1', fields: { on_air: 10, name: 'a' } },
      { label: 'P2', entity: 'project', id: '2', fields: { on_air: 15, name: 'a' } },
    ];
    const c = compareItems(items);
    const row = c.rows.find((r) => r.field === 'on_air')!;
    expect(row.delta).toEqual([0, 5]);
    expect(row.delta_pct).toEqual([0, 50]);
    expect(row.reason).toContain('delta');
    expect(c.citations[0]?.[0]).toMatchObject({ entity: 'project', id: '1' });
    expect(compareExport(items)).toContain('| on_air | 10 | 15 |');
  });
  it('convert carries owner, due date, linked record and duplicate flag', () => {
    const p = convertProposal({
      target: 'task', question: 'Fix VSWR', answer: 'do it',
      sources: [{ entity: 'site', id: '9', display: 'S9' }],
      owner_id: '00000000-0000-0000-0000-000000000001', due_days: 3,
      existing_titles: ['fix vswr'], now: new Date('2026-12-13T00:00:00Z'),
    });
    expect(p.due_date).toBe('2026-12-16');
    expect(p.linked_record).toEqual({ entity: 'site', id: '9' });
    expect(p.possible_duplicate).toBe(true);
    expect(p.requires_confirmation).toBe(true);
  });
  it('research dossier: sources deduped/capped, gaps, confidence, limits, no invented external', () => {
    const d = researchDossier({
      question: 'delay?', maxSources: 1, allowExternal: false, lang: 'en',
      results: [
        { step: 's1', text: 'sites 10', sources: [{ entity: 'site', id: '1', display: 'A' }, { entity: 'site', id: '2', display: 'B' }] },
        { step: 's2', text: 'sites 12', sources: [], unsourced: true },
      ],
    });
    expect(d.sources).toHaveLength(1);
    expect(d.gaps).toEqual(['s2']);
    expect(d.confidence).toBe(0.5);
    expect(d.external_sources).toEqual([]);
    expect(d.limits.join(' ')).toContain('External sources are off');
    expect(d.contradictions.join(' ')).toContain('sites');
  });
  it('new settings default safe: external share/research off, confirm-before-write on', () => {
    const e = normalizeExtensions(undefined);
    expect(e.save_share.allow_external_share).toBe(false);
    expect(e.research.allow_external).toBe(false);
    expect(e.multi_step.require_confirm_before_write).toBe(true);
    expect(normalizeExtensions({ save_share: { enabled: true, allow_share: true, retention_days: 30 } }).save_share.allow_external_share).toBe(false);
  });
});
