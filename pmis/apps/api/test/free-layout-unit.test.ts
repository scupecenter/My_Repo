import * as Xlsx from './workbook';
import { describe, expect, it } from 'vitest';
import { detectTables, headerKey, readFreeLayout } from '../src/master-import/free-layout';
import { colLetter, type SheetCell, type SheetData } from '../src/master-import/ooxml-reader';

/** DI-6: the reader of spreadsheets with a layout of their own. Pure: no database. */
const sheetOf = (grid: (string | number | boolean | null)[][], startRow = 1, name = 'S'): SheetData => {
  const rows = new Map<number, Map<string, SheetCell>>();
  grid.forEach((r, k) => {
    const m = new Map<string, SheetCell>();
    r.forEach((v, c) => { if (v !== null) m.set(colLetter(c + 1), { v, f: false }); });
    if (m.size) rows.set(startRow + k, m);
  });
  return { name, rows };
};

describe('headerKey', () => {
  it('makes a stable key and keeps Arabic letters', () => {
    expect(headerKey('  Site ID ')).toBe('site_id');
    expect(headerKey('PO No. (2026)')).toBe('po_no_2026');
    expect(headerKey('اسم الموقع')).toBe('اسم_الموقع');
    expect(headerKey('---')).toBe('column');
  });
});

describe('detectTables', () => {
  it('finds a header under a title, drops the total row and types the columns', () => {
    const t = detectTables(sheetOf([
      ['Delivery report, week 12'],
      [null],
      ['Site', 'Contractor', 'Qty', 'Date'],
      ['TRP-001', 'Alpha', 4, '2026-11-01'],
      ['TRP-002', 'Beta', 6, '2026-11-02'],
      ['Total', null, 10, null],
    ]));
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ title: 'Delivery report, week 12', header_row: 3, first_row: 4, last_row: 5 });
    expect(t[0]!.columns.map((c) => [c.key, c.type])).toEqual([['site', 'text'], ['contractor', 'text'], ['qty', 'number'], ['date', 'date']]);
    expect(t[0]!.rows).toHaveLength(2);
    expect(t[0]!.rows[1]!.values).toEqual({ site: 'TRP-002', contractor: 'Beta', qty: 6, date: '2026-11-02' });
    expect(t[0]!.dropped).toEqual([{ row_no: 6, reason: 'total_row' }]);
  });

  it('finds two tables separated by blank rows and makes duplicate headers unique', () => {
    const t = detectTables(sheetOf([
      ['Item', 'Qty', 'Qty'],
      ['Cable', 1, 2],
      ['Pole', 3, 4],
      [null],
      [null],
      ['Name', 'Phone'],
      ['Ali', '0911'],
    ]));
    expect(t).toHaveLength(2);
    expect(t[0]!.columns.map((c) => c.key)).toEqual(['item', 'qty', 'qty_2']);
    expect(t[0]!.notes).toHaveLength(1);
    expect(t[1]).toMatchObject({ header_row: 6 });
    expect(t[1]!.rows[0]!.values).toEqual({ name: 'Ali', phone: '0911' });
  });

  it('keeps going over one blank row, skips a lone section row, and reads Arabic headers', () => {
    const t = detectTables(sheetOf([
      ['الموقع', 'الكمية', 'الملاحظة'],
      ['TRP-1', 5, 'تم'],
      [null],
      ['TRP-2', 7, null],
      ['Zone B', null, null],
      ['TRP-3', 2, 'x'],
    ]));
    expect(t).toHaveLength(1);
    expect(t[0]!.rows.map((r) => r.values['الموقع'])).toEqual(['TRP-1', 'TRP-2', 'TRP-3']);
    expect(t[0]!.dropped).toEqual([{ row_no: 5, reason: 'section_row' }]);
  });

  it('returns nothing for a sheet that has no header over data, and has no row limit unless one is passed in', () => {
    expect(detectTables(sheetOf([[1, 2], [3, 4]]))).toEqual([]);
    expect(detectTables(sheetOf([['Only one cell']]))).toEqual([]);
    const big = detectTables(sheetOf([['A', 'B'], ['x', 1], ['y', 2], ['z', 3]]), { maxTables: 5, maxRows: 2, headerLookAhead: 3, maxGapRows: 2 } as never);
    expect(big[0]!.rows).toHaveLength(2);
    expect(big[0]!.dropped).toEqual([{ row_no: 4, reason: 'row_limit' }]);
    const all = detectTables(sheetOf([['A', 'B'], ['x', 1], ['y', 2], ['z', 3]]));
    expect(all[0]!.rows).toHaveLength(3);
    expect(all[0]!.dropped).toEqual([]);
  });
});

describe('readFreeLayout', () => {
  it('reads every sheet of a real workbook and refuses a file that is not an xlsx', async () => {
    const wb = new Xlsx.Workbook();
    const a = wb.addWorksheet('Plan');
    a.addRow(['Weekly plan']);
    a.addRow([]);
    a.addRow(['Site', 'Planned', 'Due']);
    a.addRow(['TRP-001', 3, new Date(Date.UTC(2026, 10, 5))]);
    a.addRow(['TRP-002', 5, new Date(Date.UTC(2026, 10, 6))]);
    wb.addWorksheet('Empty');
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await readFreeLayout('plan.xlsx', buf);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheets.map((s) => s.name)).toEqual(['Plan', 'Empty']);
    const t = r.sheets[0]!.tables[0]!;
    expect(t).toMatchObject({ title: 'Weekly plan', header_row: 3 });
    expect(t.rows[0]!.values).toEqual({ site: 'TRP-001', planned: 3, due: '2026-11-05' });
    expect(r.sheets[1]!.tables).toEqual([]);
    expect(await readFreeLayout('plan.xlsm', buf)).toMatchObject({ ok: false, reason: 'macros_not_allowed' });
    expect(await readFreeLayout('plan.xlsx', Buffer.from('not a zip'))).toMatchObject({ ok: false });
  });
});
