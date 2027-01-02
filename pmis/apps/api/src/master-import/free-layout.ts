import { ExcelWorkerError, extractWorkbookInWorker } from '../imports/excel-worker';
import { excelSecuritySettings } from '../imports/excel-security';
import { colIndex, colLetter, OoxmlWorkbook, type SheetCell, type SheetData } from './ooxml-reader';

/**
 * Data intake DI-6: a reader for spreadsheets whose layout is not ours. A sheet may start with a title, hold the header row on row 4, carry two tables one
 * below the other, repeat a total row or leave a blank row inside. The reader finds each table (its header row, its columns, its rows) and says what it left
 * out and why. It is read-only and pure: nothing is written, no record is matched or changed here; DI-3 and DI-7 take its tables. The package is checked by
 * The isolated reader guards it first (no macros, no embedded objects, no external links, no zip bomb);
 * formulas are never evaluated (the cached result is read).
 */

interface FreeColumn {
  col: string;
  header: string;
  /** The header as an object key: lower case, runs of other characters as one underscore, unique in the table. */
  key: string;
  type: 'text' | 'number' | 'date' | 'boolean' | 'mixed' | 'empty';
  filled: number;
}
interface FreeRow { row_no: number; values: Record<string, string | number | boolean | null> }
export interface FreeTable {
  sheet: string;
  title: string | null;
  header_row: number;
  first_row: number;
  last_row: number;
  columns: FreeColumn[];
  rows: FreeRow[];
  dropped: { row_no: number; reason: 'total_row' | 'section_row' | 'empty_row' | 'row_limit' }[];
  /** The header names that were not unique or not named (the key was changed or the column was named by its letter). */
  notes: string[];
}
export interface FreeLayoutLimits { maxTables: number; maxRows: number; headerLookAhead: number; maxGapRows: number }
const FREE_LAYOUT_LIMITS: FreeLayoutLimits = { maxTables: Number.POSITIVE_INFINITY, maxRows: 1_048_576, headerLookAhead: 3, maxGapRows: 2 }; // any number of tables; rows bounded only by the .xlsx sheet itself

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TOTAL = /^\s*(grand\s+total|sub\s*total|total|sum|المجموع|الاجمالي|الإجمالي|إجمالي)\b/i;

const textOf = (c: SheetCell | undefined): string | null => (c && !c.e && c.v !== null && c.v !== undefined ? String(c.v).trim() || null : null);
const looksNumeric = (s: string): boolean => /^[-+]?[\d\s,.]+%?$/.test(s) && /\d/.test(s);

export const headerKey = (h: string): string =>
  h.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+/, '').replace(/([^_])_+$/, '$1') || 'column';

interface Line { row: number; cells: Map<number, SheetCell> }

function lines(sheet: SheetData): Line[] {
  return [...sheet.rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, m]) => {
    const cells = new Map<number, SheetCell>();
    for (const [letters, c] of m) if (textOf(c) !== null || (c.v !== null && !c.e)) cells.set(colIndex(letters), c);
    return { row, cells };
  }).filter((l) => l.cells.size > 0);
}

/** A header row: two or more filled cells, all words (no number or date), short, different from each other. */
function headerLike(l: Line): boolean {
  const vals = [...l.cells.values()];
  if (vals.length < 2) return false;
  const seen = new Set<string>();
  for (const c of vals) {
    if (typeof c.v !== 'string') return false;
    const t = c.v.trim();
    if (!t || t.length > 80 || looksNumeric(t) || ISO_DATE.test(t)) return false;
    seen.add(t.toLowerCase());
  }
  return seen.size >= Math.ceil(vals.length * 0.5);
}

function dataBelow(ls: Line[], at: number, headerCols: number[], lookAhead: number): boolean {
  const need = Math.max(1, Math.ceil(headerCols.length / 2));
  for (let j = at + 1; j < ls.length && j <= at + lookAhead; j++) {
    const hit = headerCols.filter((c) => ls[j]!.cells.has(c)).length;
    if (hit >= need) return true;
  }
  return false;
}

function typeOf(vals: (string | number | boolean | null)[]): FreeColumn['type'] {
  const v = vals.filter((x): x is string | number | boolean => x !== null);
  if (!v.length) return 'empty';
  const kinds = new Set(v.map((x) => (typeof x === 'number' ? 'number' : typeof x === 'boolean' ? 'boolean' : ISO_DATE.test(x) ? 'date' : 'text')));
  return kinds.size === 1 ? ([...kinds][0] as FreeColumn['type']) : 'mixed';
}

/** The tables of one sheet, top to bottom. */
export function detectTables(sheet: SheetData, limits: FreeLayoutLimits = FREE_LAYOUT_LIMITS): FreeTable[] {
  const ls = lines(sheet);
  const tables: FreeTable[] = [];
  let i = 0;
  let title: string | null = null;
  while (i < ls.length && tables.length < limits.maxTables) {
    const h = ls[i]!;
    const cols = [...h.cells.keys()].sort((a, b) => a - b);
    if (!(headerLike(h) && dataBelow(ls, i, cols, limits.headerLookAhead))) {
      if (h.cells.size === 1) title = textOf([...h.cells.values()][0]) ?? title;
      i++;
      continue;
    }
    const notes: string[] = [];
    const used = new Set<string>();
    const columns: FreeColumn[] = cols.map((ci) => {
      const header = textOf(h.cells.get(ci)) as string;
      let key = headerKey(header);
      if (used.has(key)) { let n = 2; while (used.has(`${key}_${n}`)) n++; notes.push(`duplicate header "${header}" in ${colLetter(ci)} became ${key}_${n}`); key = `${key}_${n}`; }
      used.add(key);
      return { col: colLetter(ci), header, key, type: 'empty', filled: 0 };
    });
    const colIdx = cols;
    const first = colIdx[0]!;
    const last = colIdx[colIdx.length - 1]!;
    const rows: FreeRow[] = [];
    const dropped: FreeTable['dropped'] = [];
    let j = i + 1;
    let prev = h.row;
    let lastRow = h.row;
    while (j < ls.length) {
      const l = ls[j]!;
      if (l.row - prev - 1 >= limits.maxGapRows) break;
      const inSpan = [...l.cells.keys()].filter((c) => c >= first && c <= last);
      if (!inSpan.length) { prev = l.row; j++; continue; }
      if (headerLike(l) && dataBelow(ls, j, [...l.cells.keys()].sort((a, b) => a - b), limits.headerLookAhead)) break;
      prev = l.row;
      const firstText = textOf(l.cells.get(inSpan.sort((a, b) => a - b)[0]!));
      const filled = colIdx.filter((c) => l.cells.has(c)).length;
      if (firstText && TOTAL.test(firstText)) { dropped.push({ row_no: l.row, reason: 'total_row' }); j++; continue; }
      if (filled === 1 && colIdx.length > 2 && rows.length > 0) { dropped.push({ row_no: l.row, reason: 'section_row' }); j++; continue; }
      if (rows.length >= limits.maxRows) { dropped.push({ row_no: l.row, reason: 'row_limit' }); j++; continue; }
      const values: FreeRow['values'] = {};
      colIdx.forEach((c, k) => { const cell = l.cells.get(c); values[columns[k]!.key] = cell && cell.v !== undefined ? (typeof cell.v === 'string' ? cell.v.trim() || null : cell.v) : null; });
      rows.push({ row_no: l.row, values });
      lastRow = l.row;
      j++;
    }
    columns.forEach((c) => {
      const vals = rows.map((r) => r.values[c.key] ?? null);
      c.type = typeOf(vals);
      c.filled = vals.filter((x) => x !== null).length;
    });
    tables.push({ sheet: sheet.name, title, header_row: h.row, first_row: rows[0]?.row_no ?? h.row, last_row: lastRow, columns, rows, dropped, notes });
    title = null;
    i = j;
  }
  return tables;
}

export interface FreeLayoutResult { ok: true; sheets: { name: string; tables: FreeTable[] }[] }
export interface FreeLayoutRefusal { ok: false; reason: string; detail: string }

/**
 * Reads every sheet of an .xlsx file and returns its tables. The guard and the one and only parse
 * run in the isolated reader (item 6); the tables are detected from that extraction.
 */
export async function readFreeLayout(fileName: string, buf: Buffer, limits: FreeLayoutLimits = FREE_LAYOUT_LIMITS): Promise<FreeLayoutResult | FreeLayoutRefusal> {
  try {
    const extracted = await extractWorkbookInWorker(buf, excelSecuritySettings(), {
      fileName, legacyMasterCompare: true, maxRow: 6000 + limits.maxRows,
    });
    const wb = new OoxmlWorkbook(extracted.read);
    const sheets = wb.sheetNames.map((name) => ({ name, tables: detectTables(wb.sheet(name, 6000 + limits.maxRows) ?? { name, rows: new Map() }, limits) }));
    return { ok: true, sheets };
  } catch (e) {
    if (e instanceof ExcelWorkerError) {
      return { ok: false, reason: e.reason ?? 'not_xlsx', detail: e.code === 'parse' ? 'The file is not a readable .xlsx workbook.' : e.message };
    }
    throw e;
  }
}
