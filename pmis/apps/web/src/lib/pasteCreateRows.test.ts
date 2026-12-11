import { describe, expect, it } from 'vitest';
import { PASTE_MAX_CELLS, normalizeNumberText, parsePastedValue, planPasteCreate, type PasteColumn } from './pasteCreateRows';

const cols: PasteColumn[] = [
  { code: 'title', type: 'text', required: true, readOnly: false, locked: false },
  { code: 'qty', type: 'number', required: false, readOnly: false, locked: false },
  { code: 'due', type: 'date', required: false, readOnly: false, locked: false },
  { code: 'score', type: 'number', required: false, readOnly: true, locked: false },
];

describe('parsePastedValue', () => {
  it('reads Arabic-Indic digits, grouping and a trailing percent', () => {
    expect(normalizeNumberText('١٬٢٣٤٫٥')).toBe('1234.5');
    expect(parsePastedValue('12%', cols[1]!)).toEqual({ ok: true, value: 0.12 });
    expect(parsePastedValue('١٢', cols[1]!)).toEqual({ ok: true, value: 12 });
    expect(parsePastedValue('abc', cols[1]!)).toEqual({ ok: false, reason: 'unparseable' });
  });
  it('takes ISO dates only', () => {
    expect(parsePastedValue('2026-12-01', cols[2]!)).toEqual({ ok: true, value: '2026-12-01' });
    expect(parsePastedValue('01/12/2026', cols[2]!)).toEqual({ ok: false, reason: 'unparseable' });
  });
  it('never writes a read-only (computed) cell', () => {
    expect(parsePastedValue('5', cols[3]!)).toEqual({ ok: false, reason: 'not_editable' });
  });
  it('an empty cell is no value, never a clear', () => {
    expect(parsePastedValue('  ', cols[0]!)).toEqual({ ok: true, value: undefined });
  });
});

describe('planPasteCreate', () => {
  const base = { anchorRow: 0, anchorCol: 0, columns: cols, rowIds: ['r1', 'r2'], siteIds: ['s1', 's1'] as (string | null)[], canCreate: true, maxNewRows: 500 };
  it('updates the loaded rows and creates the overflow rows', () => {
    const plan = planPasteCreate({ ...base, text: 'A\t1\nB\t2\nC\t3\nD\t4' });
    expect(plan.updates.map((u) => u.recordId)).toEqual(['r1', 'r2']);
    expect(plan.updates[0]!.data).toEqual({ title: 'A', qty: 1 });
    expect(plan.creates.map((c) => c.data)).toEqual([{ title: 'C', qty: 3 }, { title: 'D', qty: 4 }]);
    expect(plan.creates[0]!.site_id).toBe('s1');
    expect(plan.rejected).toEqual([]);
  });
  it('rejects the overflow rows when paste-create is off, and never creates', () => {
    const plan = planPasteCreate({ ...base, canCreate: false, text: 'A\t1\nB\t2\nC\t3' });
    expect(plan.creates).toEqual([]);
    expect(plan.rejected).toEqual([{ row: 2, reason: 'no_create' }]);
  });
  it('fills a required field from its column default, else rejects the row', () => {
    const withDefault: PasteColumn[] = [{ ...cols[0]!, defaultValue: 'Untitled' }, ...cols.slice(1)];
    const one = { ...base, rowIds: ['r1'], siteIds: ['s1'] as (string | null)[] };
    const plan = planPasteCreate({ ...one, columns: withDefault, text: 'A\n\t5\n\t6' });
    expect(plan.creates.map((c) => c.data)).toEqual([{ qty: 5, title: 'Untitled' }, { qty: 6, title: 'Untitled' }]);
    const plan2 = planPasteCreate({ ...one, text: 'A\n\t5' });
    expect(plan2.creates).toEqual([]);
    expect(plan2.rejected).toEqual([{ row: 1, reason: 'missing_required' }]);
  });
  it('caps the created rows at the organisation maximum', () => {
    const plan = planPasteCreate({ ...base, maxNewRows: 1, text: 'A\nB\nC\nD' });
    expect(plan.creates).toHaveLength(1);
    expect(plan.rejected).toEqual([{ row: 3, reason: 'too_many_new_rows' }]);
  });
  it('refuses a block over the cell limit whole', () => {
    const big = Array.from({ length: PASTE_MAX_CELLS / 2 + 1 }, () => 'x\ty').join('\n');
    const plan = planPasteCreate({ ...base, text: big });
    expect(plan.tooManyCells).toBe(true);
    expect(plan.updates).toEqual([]);
    expect(plan.creates).toEqual([]);
  });
});
