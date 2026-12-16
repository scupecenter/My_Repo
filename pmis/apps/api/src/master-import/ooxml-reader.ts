import { ExcelEngineError, colIndex, colLetter, readExcelWorkbook } from '../excel/excel-engine';

export { colIndex, colLetter };

/**
 * The legacy Master import's view of a workbook, kept in its old shape. The reading itself is done by the one
 * spreadsheet engine (src/excel) in its legacy Master comparison mode: only the wanted sheets are read, formulas
 * are never evaluated (a formula cell is reported as such, with the value the file cached for it, used only to
 * compare and never written), and the inert parts a real Master carries are tolerated. Call guardXlsx() first:
 * it refuses macros, embedded objects, external links and zip bombs before this reader runs.
 */

export interface SheetCell {
  /** The value: a string, a number, a boolean, or an ISO date (yyyy-mm-dd) for a number in a date format. */
  v: string | number | boolean | null;
  /** The cell held a formula (v is its cached result). */
  f: boolean;
  /** The cell holds an error value (#N/A ...). */
  e?: boolean;
}

export interface SheetData {
  name: string;
  /** rows[rowNumber][columnLetter] */
  rows: Map<number, Map<string, SheetCell>>;
}

export class OoxmlError extends Error {}

export class OoxmlWorkbook {
  readonly sheetNames: string[];
  private readonly wanted: string[];
  private readonly buf: Buffer;
  private cache = new Map<string, SheetData | null>();

  constructor(buf: Buffer, wantedSheets: string[]) {
    this.buf = buf;
    this.wanted = wantedSheets;
    try {
      // The package directory first: sheet names without reading any sheet.
      this.sheetNames = readExcelWorkbook(buf, { sheets: [], legacyMasterCompare: true }).sheetNames;
    } catch (err) {
      throw new OoxmlError(err instanceof ExcelEngineError ? err.message : 'not a readable workbook');
    }
  }

  /** Reads the cells of one sheet, rows 1 to maxRow, columns 1 to maxCol. Missing sheet: null. */
  sheet(name: string, maxRow = 6000, maxCol = 400): SheetData | null {
    if (!this.sheetNames.includes(name)) return null;
    const key = `${name}:${maxRow}:${maxCol}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    let out: SheetData | null;
    try {
      const wb = readExcelWorkbook(this.buf, {
        sheets: this.wanted.length ? this.wanted : [name],
        maxRow,
        maxCol,
        legacyMasterCompare: true,
        maxCells: Math.max(2000000, maxRow * maxCol),
      });
      const found = wb.sheets.find((s) => s.name === name);
      if (!found) {
        out = null;
      } else {
        const rows = new Map<number, Map<string, SheetCell>>();
        for (const [rn, cells] of found.rows) {
          const mapped = new Map<string, SheetCell>();
          for (const [letter, cell] of cells) {
            const v = cell.value instanceof Date ? new Date(Math.round(cell.value.getTime() / 86400000) * 86400000).toISOString().slice(0, 10) : cell.value;
            mapped.set(letter, cell.error ? { v, f: cell.formula === true, e: true } : { v, f: cell.formula === true });
          }
          if (mapped.size) rows.set(rn, mapped);
        }
        out = { name, rows };
      }
    } catch (err) {
      throw new OoxmlError(err instanceof ExcelEngineError ? err.message : 'not a readable workbook');
    }
    this.cache.set(key, out);
    return out;
  }
}

const text = (c: SheetCell | undefined): string | null => (c && c.v !== null && c.v !== undefined && !c.e ? String(c.v).trim() || null : null);

/**
 * The header of each column of the Master sheet: the three header rows (group, sub-group, name) become "sub-group / name", or the sub-group (or the
 * group) alone when the column has no name, as master_columns stores them. A merged sub-group cell only fills its first column: it is carried to the right
 * until the next one.
 */
export function masterHeaders(sheet: SheetData, width = 260): { col: string; header: string }[] {
  const r1 = sheet.rows.get(1) ?? new Map<string, SheetCell>();
  const r2 = sheet.rows.get(2) ?? new Map<string, SheetCell>();
  const r3 = sheet.rows.get(3) ?? new Map<string, SheetCell>();
  const out: { col: string; header: string }[] = [];
  let mid: string | null = null;
  for (let i = 1; i <= width; i++) {
    const L = colLetter(i);
    const top = text(r1.get(L));
    const m2 = text(r2.get(L));
    const name = text(r3.get(L));
    if (m2) mid = m2;
    else if (top) mid = null;
    const header = name ? (m2 ?? mid ? `${m2 ?? mid} / ${name}` : name) : m2 ?? top;
    if (header) out.push({ col: L, header });
  }
  return out;
}
