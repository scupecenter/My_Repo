import { describe, expect, it } from 'vitest';
import { classifyInbox, normHeading, normName, type InboxRule } from '../src/master-import/inbox-classify';
import { detectTables } from '../src/master-import/free-layout';
import { colLetter, type SheetCell, type SheetData } from '../src/master-import/ooxml-reader';

/** DI-7 (migration 10032): the file inbox classifier. Pure: no database. */
const sheetOf = (grid: (string | number | boolean | null)[][], startRow = 1, name = 'S'): SheetData => {
  const rows = new Map<number, Map<string, SheetCell>>();
  grid.forEach((r, k) => {
    const m = new Map<string, SheetCell>();
    r.forEach((v, c) => { if (v !== null) m.set(colLetter(c + 1), { v, f: false }); });
    if (m.size) rows.set(startRow + k, m);
  });
  return { name, rows };
};

const RULES: InboxRule[] = [
  { kind: 'site', words: ['site', 'site name', 'الموقع', 'اسم الموقع'] },
  { kind: 'contractor', words: ['contractor', 'المقاول', 'اسم المقاول'] },
  { kind: 'user', words: ['user', 'employee', 'الموظف'] },
  { kind: 'demand', words: ['demand', 'الطلب'] },
  { kind: 'project', words: ['project', 'المشروع'] },
];
const LIMITS = { min_score: 2, max_tables: 20, max_rows: 5000 };

describe('normHeading / normName', () => {
  it('strips Arabic diacritics and spaces before matching, and keeps words apart for names', () => {
    expect(normHeading('اسم الموقع')).toBe('اسمالموقع');
    expect(normHeading('اسمُ الموقِع')).toBe('اسمالموقع');
    expect(normHeading('Site Name')).toBe('sitename');
    expect(normHeading('المقاولون')).toBe('المقاولون');
    expect(normName('  Hilltop   Relay  ')).toBe('hilltop relay');
    expect(normName('اسمُ الموقِع')).toBe('اسم الموقع');
  });
});

describe('classifyInbox', () => {
  it('scores exact 3 and contains 2, and classifies an Arabic site table', () => {
    const tables = detectTables(sheetOf([
      ['اسم الموقع', 'الملاحظة'],
      ['TRP-1', 'تم'],
      ['TRP-2', 'قيد التنفيذ'],
    ]));
    const plan = classifyInbox('plan.xlsx', tables, RULES, LIMITS, true);
    expect(plan.totals).toMatchObject({ tables: 1, planned: 1, skipped: 0, names: 2 });
    expect(plan.tables[0]).toMatchObject({ kind: 'site', score: 3, staged: true, name_column: 'اسم الموقع', names: ['TRP-1', 'TRP-2'] });
  });

  it('breaks a tie by the fixed order site, then contractor, then user, and shows the score and chosen kind', () => {
    const tables = detectTables(sheetOf([
      ['Site Contractor', 'Phone'],
      ['Alpha', '0911'],
    ]));
    const plan = classifyInbox('plan.xlsx', tables, RULES, LIMITS, true);
    expect(plan.tables[0]).toMatchObject({ kind: 'site', score: 2, scores: { site: 2, contractor: 2 } });
  });

  it('skips below the minimum score, with no rule matched, and with no names left', () => {
    const low = detectTables(sheetOf([
      ['SiteX', 'Qty'],
      ['A', 1],
    ]));
    expect(classifyInbox('a.xlsx', low, RULES, { ...LIMITS, min_score: 5 }, true).tables[0]).toMatchObject({ kind: 'site', score: 2, skip_reason: 'below_min_score' });
    const none = detectTables(sheetOf([
      ['Colour', 'Weight'],
      ['red', 4],
    ]));
    expect(classifyInbox('b.xlsx', none, RULES, LIMITS, true).tables[0]).toMatchObject({ kind: null, skip_reason: 'no_rule_matched' });
    const twice = detectTables(sheetOf([
      ['Site', 'Note'],
      ['Same Name', 'a'],
      [null, null],
      [null, null],
      ['Site', 'Note'],
      ['Same Name', 'b'],
    ]));
    const twicePlan = classifyInbox('c.xlsx', twice, RULES, LIMITS, true);
    expect(twicePlan.tables[1]).toMatchObject({ kind: 'site', skip_reason: 'no_values', duplicates: 1 });
  });

  it('de-duplicates names across tables of the same file before display, per kind', () => {
    const tables = detectTables(sheetOf([
      ['Site', 'Note'],
      ['Hilltop Relay', 'a'],
      ['hilltop  relay', 'b'],
      [null, null],
      [null, null],
      ['Site', 'Note'],
      ['Hilltop Relay', 'c'],
      ['Other Site', 'd'],
    ]));
    expect(tables).toHaveLength(2);
    const plan = classifyInbox('d.xlsx', tables, RULES, LIMITS, true);
    expect(plan.tables[0]!.names).toEqual(['Hilltop Relay']);
    expect(plan.tables[0]!.duplicates).toBe(1);
    expect(plan.tables[1]!.names).toEqual(['Other Site']);
    expect(plan.tables[1]!.duplicates).toBe(1);
    expect(plan.totals.names).toBe(2);
  });

  it('classifies demand and project tables but never stages them', () => {
    const tables = detectTables(sheetOf([
      ['Demand', 'Owner'],
      ['New coverage', 'Ali'],
    ]));
    const plan = classifyInbox('e.xlsx', tables, RULES, LIMITS, true);
    expect(plan.tables[0]).toMatchObject({ kind: 'demand', staged: false, names: ['New coverage'] });
    expect(plan.tables[0]!.note).toContain('PMO-02');
    expect(plan.totals).toMatchObject({ planned: 0, skipped: 1 });
  });

  it('picks the text column with the most filled values as the name column', () => {
    const tables = detectTables(sheetOf([
      ['Code', 'Site', 'Qty'],
      ['C1', 'Hilltop', 4],
      ['C2', 'Valley', 6],
      [null, 'Ridge', 1],
    ]));
    const plan = classifyInbox('f.xlsx', tables, RULES, LIMITS, true);
    expect(plan.tables[0]).toMatchObject({ kind: 'site', name_column: 'Site', names: ['Hilltop', 'Valley', 'Ridge'] });
  });
});
