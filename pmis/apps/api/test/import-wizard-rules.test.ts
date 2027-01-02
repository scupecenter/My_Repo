import { describe, expect, it } from 'vitest';
import { cleanCell, closest, fold, likeness, mapColumns, parseDay, type WizCol } from '../src/templates/import-wizard-rules';

const cols: WizCol[] = [
  { code: 'site', header: 'Site ID', type: 'text', kind: 'site' },
  { code: 'test_date', header: 'Test Date', type: 'date', kind: 'field' },
  { code: 'result', header: 'Result', type: 'list', kind: 'field', options: ['Pass', 'Fail', 'To retest'] },
  { code: 'measured_value', header: 'Measured Value', type: 'number', kind: 'field' },
  { code: 'rec', header: 'Record', type: 'text', kind: 'record_id' },
];
const opts = { whitespace: true, dates: true, lists: true };

describe('Import wizard rules (FR-16)', () => {
  it('folds case, accents, punctuation and spaces', () => {
    expect(fold('  Site-ID (code) ')).toBe('site id code');
    expect(fold('Café\u00a0Lé')).toBe('cafe le');
    expect(likeness('Measured Value', 'measured  value')).toBe(1);
  });

  it('maps columns by name, alias and meaning, once each, never onto derived or id columns', () => {
    const m = mapColumns(cols, ['Test date', 'Plant', 'Measured val.', 'Outcome', 'Record'], new Map([['site', ['Plant']], ['result', ['Outcome']]]));
    const by = (c: string) => m.find((x) => x.code === c)!;
    expect(by('test_date')).toMatchObject({ source: 0, how: 'exact' });
    expect(by('site')).toMatchObject({ source: 1, how: 'alias' });
    expect(mapColumns(cols, ['SITE'], new Map())[0]).toMatchObject({ source: 0, how: 'exact' });
    expect(by('measured_value')).toMatchObject({ source: 2, how: 'similar' });
    expect(by('result')).toMatchObject({ source: 3, how: 'alias' });
    expect(by('rec').source).toBeNull();
  });

  it('leaves a header that fits nothing unmapped and never uses a file column twice', () => {
    const m = mapColumns(cols, ['Site ID', 'Site ID', 'Colour'], new Map());
    expect(m.filter((x) => x.source !== null)).toHaveLength(1);
    expect(m.find((x) => x.code === 'site')!.source).toBe(0);
  });

  it('reads days written in common ways, day first when ambiguous', () => {
    expect(parseDay('2026-03-12')).toBe('2026-03-12');
    expect(parseDay('12/03/2026')).toBe('2026-03-12');
    expect(parseDay('12 Mar 2026')).toBe('2026-03-12');
    expect(parseDay('March 12, 2026')).toBe('2026-03-12');
    expect(parseDay('١٢/٠٣/٢٠٢٦')).toBe('2026-03-12');
    expect(parseDay('31/02/2026')).toBeNull();
    expect(parseDay('soon')).toBeNull();
  });

  it('suggests whitespace, date, number, yes/no and list-label fixes, and flags what it cannot place', () => {
    const t = cols[1]!;
    expect(cleanCell(t, ' 12/03/2026 ', opts)).toMatchObject({ value: '2026-03-12', unmatched: false, fixes: [{ kind: 'whitespace' }, { kind: 'date' }] });
    expect(cleanCell(t, 'someday', opts).unmatched).toBe(true);
    expect(cleanCell(cols[2]!, ' pass ', opts)).toMatchObject({ value: 'Pass', fixes: [{ kind: 'whitespace' }, { kind: 'list', after: 'Pass' }] });
    expect(cleanCell(cols[2]!, 'TO  RETEST', opts).value).toBe('To retest');
    expect(cleanCell(cols[2]!, 'Passed', opts)).toMatchObject({ value: 'Passed', unmatched: true });
    expect(cleanCell(cols[3]!, '1,250.5', opts)).toMatchObject({ value: 1250.5, fixes: [{ kind: 'number' }] });
    expect(cleanCell({ code: 'y', header: 'Y', type: 'yes_no', kind: 'field' }, 'نعم', opts)).toMatchObject({ value: 'Yes' });
  });

  it('applies only the kinds that are on', () => {
    expect(cleanCell(cols[1]!, '12/03/2026', { whitespace: true, dates: false, lists: true })).toMatchObject({ value: '12/03/2026', fixes: [] });
    expect(cleanCell(cols[2]!, 'pass', { whitespace: true, dates: true, lists: false })).toMatchObject({ value: 'pass', fixes: [] });
    expect(cleanCell(cols[0]!, '  S1 ', { whitespace: false, dates: true, lists: true })).toMatchObject({ value: '  S1 ', fixes: [] });
  });

  it('a list that allows another value never flags a new value', () => {
    expect(cleanCell({ code: 'l', header: 'L', type: 'list', kind: 'field', options: ['A'], allow_other: true }, 'B', opts).unmatched).toBe(false);
  });

  it('offers the nearest list values to one that matches none', () => {
    expect(closest('Pas', ['Pass', 'Fail', 'To retest'])[0]).toMatchObject({ option: 'Pass' });
    expect(closest('zzz', ['Pass'])).toEqual([]);
  });
});
