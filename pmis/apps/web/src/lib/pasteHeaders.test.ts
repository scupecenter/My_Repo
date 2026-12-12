import { describe, expect, it } from 'vitest';
import {
  cleanPasteSettings, convertValue, detectHeaderRow, matchHeaders, normaliseHeader, planPaste,
  previewRequired, rangeCellCount, rangesToTsv, PASTE_SETTINGS_SEED, type PasteField,
} from './pasteHeaders';

const riskFields: PasteField[] = [
  { code: 'title', label_en: 'Risk', label_ar: 'الخطر', type: 'text' },
  { code: 'probability', label_en: 'Probability', label_ar: 'الاحتمال', type: 'number' },
  { code: 'impact', label_en: 'Impact', label_ar: 'الأثر', type: 'number' },
  { code: 'exposure', label_en: 'Exposure', label_ar: 'التعرض', type: 'number', read_only: true },
  { code: 'owner', label_en: 'Owner', label_ar: 'المالك', type: 'text' },
  { code: 'response', label_en: 'Response', label_ar: 'الاستجابة', type: 'text' },
  { code: 'status', label_en: 'Status', label_ar: 'الحالة', type: 'list', options: [
    { value: 'open', label_en: 'Open', label_ar: 'مفتوح' }, { value: 'closed', label_en: 'Closed', label_ar: 'مغلق' }] },
  { code: 'secret_note', label_en: 'Secret note', type: 'text', locked: true },
];

describe('header matching (C3-3)', () => {
  it('matches visible English and Arabic names, synonyms and fuzzy spellings — never by position', () => {
    const m = matchHeaders(['Owner', 'الاحتمال', 'Risk title', 'Probabilty', 'Impact'], riskFields);
    expect(m.map((x) => x.target)).toEqual(['owner', 'probability', 'title', 'probability', 'impact'].map((v, i) => (i === 3 ? null : v)));
    expect(m[3]!.reason).toBe('duplicate_target');
    expect(matchHeaders(['Probabilty'], riskFields)[0]).toMatchObject({ target: 'probability', how: 'fuzzy' });
    expect(matchHeaders(['likelihood'], riskFields)[0]).toMatchObject({ target: 'probability', how: 'synonym' });
  });

  it('refuses a computed or locked column and reports an unmatched column with its reason', () => {
    const m = matchHeaders(['Exposure', 'Secret note', 'Whatever'], riskFields);
    expect(m[0]).toMatchObject({ target: null, refusedTarget: 'exposure', reason: 'computed' });
    expect(m[1]).toMatchObject({ target: null, refusedTarget: 'secret_note', reason: 'locked_column' });
    expect(m[2]).toMatchObject({ target: null, reason: 'no_match' });
  });

  it('reads the saved mapping and the organisation synonyms before its own guesses', () => {
    const saved = matchHeaders(['My col'], riskFields, { saved: { 'My col': 'owner' } });
    expect(saved[0]).toMatchObject({ target: 'owner', how: 'saved' });
    const skipped = matchHeaders(['My col'], riskFields, { saved: { 'My col': null } });
    expect(skipped[0]).toMatchObject({ target: null, reason: 'skipped_saved' });
    const alias = matchHeaders(['Resp.'], riskFields, { aliases: [{ alias: 'Resp.', template_header: 'response' }] });
    expect(alias[0]).toMatchObject({ target: 'response', how: 'alias' });
    const off = matchHeaders(['Owner'], riskFields, { headerMatching: false });
    expect(off[0]).toMatchObject({ target: null, reason: 'matching_off' });
  });

  it('detects a header row only when most of it names register columns', () => {
    expect(detectHeaderRow(['Risk', 'Probability', 'Impact'], riskFields)).toBe(true);
    expect(detectHeaderRow(['Late delivery', '3', '4'], riskFields)).toBe(false);
    expect(normaliseHeader('  الاحتمالية  ')).toBe(normaliseHeader('الاحتماليه'));
  });
});

describe('paste preview plan (C3-3)', () => {
  it('converts risk probability/impact words and list labels, and skips frozen, computed and unreadable cells', () => {
    const mapping = matchHeaders(['Risk', 'Probability', 'Impact', 'Exposure', 'Status'], riskFields);
    const plan = planPaste({
      rows: [['Late delivery', 'عالي', 'medium', '12', 'مفتوح'], ['Frozen one', 'low', 'low', '4', 'open'], ['Bad', 'soon', '2', '4', 'open']],
      mapping, fields: riskFields,
      records: [{ id: 'r1', canEdit: true }, { id: 'r2', locked: true, canEdit: true }, { id: 'r3', canEdit: true }],
    });
    expect(plan.cells).toContainEqual(expect.objectContaining({ recordId: 'r1', code: 'probability', value: 4 }));
    expect(plan.cells).toContainEqual(expect.objectContaining({ recordId: 'r1', code: 'impact', value: 3 }));
    expect(plan.cells).toContainEqual(expect.objectContaining({ recordId: 'r1', code: 'status', value: 'open' }));
    expect(plan.byReason.frozen_record).toBe(4);
    expect(plan.byReason.computed).toBe(3);
    expect(plan.byReason.unparseable).toBe(1);
    expect(plan.cellCount).toBe(15);
    expect(plan.tooLarge).toBe(false);
  });

  it('refuses a block over the cell cap and reads numbers, percents, dates and yes/no', () => {
    const mapping = matchHeaders(['Risk'], riskFields);
    const big = planPaste({ rows: Array.from({ length: 5001 }, () => ['x']), mapping, fields: riskFields, records: [] });
    expect(big.tooLarge).toBe(true);
    expect(convertValue({ code: 'n', label_en: 'N', type: 'number' }, '١٬٢٥٠')).toEqual({ ok: true, value: 1250 });
    expect(convertValue({ code: 'p', label_en: 'P', type: 'percentage' }, '12%')).toEqual({ ok: true, value: 0.12 });
    expect(convertValue({ code: 'd', label_en: 'D', type: 'date' }, '05/03/2026')).toEqual({ ok: true, value: '2026-03-05' });
    expect(convertValue({ code: 'y', label_en: 'Y', type: 'yes_no' }, 'نعم')).toEqual({ ok: true, value: true });
    expect(convertValue({ code: 'f', label_en: 'F', type: 'file' }, 'x.pdf')).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('opens the preview above the organisation threshold, and always for an unmatched column', () => {
    const clean = matchHeaders(['Risk'], riskFields);
    expect(previewRequired(100, clean, PASTE_SETTINGS_SEED)).toBe(false);
    expect(previewRequired(101, clean, PASTE_SETTINGS_SEED)).toBe(true);
    expect(previewRequired(500, clean, { ...PASTE_SETTINGS_SEED, paste_preview_mandatory: false })).toBe(false);
    expect(previewRequired(2, matchHeaders(['Nope'], riskFields), PASTE_SETTINGS_SEED)).toBe(true);
    expect(cleanPasteSettings({ paste_preview_threshold: 99999 })).toEqual(PASTE_SETTINGS_SEED);
  });
});

describe('copy with headers and multiple ranges (C3-3)', () => {
  it('copies the visible translated names, one block per range, and counts distinct cells', () => {
    const grid = [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']];
    const headers = ['الخطر', 'الاحتمال', 'الأثر'];
    const rects = [{ r0: 0, r1: 0, c0: 0, c1: 1 }, { r0: 2, r1: 2, c0: 1, c1: 2 }];
    expect(rangesToTsv(grid, headers, rects, true)).toBe('الخطر\tالاحتمال\na\tb\n\nالاحتمال\tالأثر\nh\ti');
    expect(rangesToTsv(grid, headers, rects, false)).toBe('a\tb\n\nh\ti');
    expect(rangeCellCount([...rects, rects[0]!])).toBe(4);
  });
});
