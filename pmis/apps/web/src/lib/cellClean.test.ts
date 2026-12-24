import { describe, expect, it } from 'vitest';
import { cleanCell, closest, fold, likeness, parseDay, toLatinDigits, type CleanOpts, type Cleaned, type Fix, type FixKind, type WizCol } from './cellClean';
import type { PasteEdit } from './tablePaste';

/** E4: the one cell-cleaning source (lib/cellClean). */
const WHY: CleanOpts = { whitespace: true, dates: true, lists: true };

describe('cellClean', () => {
  it('converts Arabic digits, thousands commas and many date writings', () => {
    expect(toLatinDigits('١٢٣')).toBe('123');
    expect(cleanCell({ code: 'c', header: 'c', type: 'number', kind: 'number' }, '1,250.5', WHY).value).toBe(1250.5);
    expect(parseDay('12 Mar 2026')).toBe('2026-03-12');
    expect(parseDay('٢٠٢٦/٠٣/١٢')).toBe('2026-03-12');
    expect(parseDay('2026-02-31')).toBeNull();
  });
  it('folds case, accents and spacing for list variants and suggests the closest', () => {
    const col: WizCol = { code: 'c', header: 'c', type: 'list', kind: 'list', options: ['In progress'] };
    const out: Cleaned = cleanCell(col, 'IN-PROGRESS', WHY);
    expect(out.value).toBe('In progress');
    expect(out.fixes.some((f: Fix) => (f.kind as FixKind) === 'list')).toBe(true);
    expect(fold('  In—Progress ')).toBe('in progress');
    expect(likeness('in progres', 'In progress')).toBeGreaterThan(0.6);
    expect(closest('in progres', ['In progress'])[0]?.option).toBe('In progress');
    const edit: PasteEdit = { input: 'list', initial: '', options: [{ value: 'in_progress', label: 'In progress' }] };
    expect(edit.options).toHaveLength(1);
  });
  it('normalises yes/no words', () => {
    expect(cleanCell({ code: 'c', header: 'c', type: 'yes_no', kind: 'yes_no' }, 'نعم', WHY).value).toBe('Yes');
    expect(cleanCell({ code: 'c', header: 'c', type: 'yes_no', kind: 'yes_no' }, 'maybe', WHY).unmatched).toBe(true);
  });
});
