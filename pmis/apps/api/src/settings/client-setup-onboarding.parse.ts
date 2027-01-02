import { ProblemException } from '../common/problem';
import type { ExcelReadWorkbook } from '../excel/excel-engine';
import { colLetter, OoxmlWorkbook } from '../excel/ooxml-reader';

/**
 * Client Setup migration/import file parsing (contract 0.15.10870): CSV, TSV, JSON and XLSX become the same shape,
 * a header row plus data rows of source-column text values. The database maps, validates and stages the rows;
 * nothing here decides what a row means. XLSX arrives already extracted by the isolated reader (item 6)
 * and is read from that extraction through the read-only OoxmlWorkbook view (first sheet,
 * header row 1) in strict values-only mode: formulas, macros, external links and unknown parts
 * refuse the file — the legacy Master comparison mode is for the Master import alone.
 */

export interface ParsedFile {
  headers: string[];
  rows: { row_no: number; values: Record<string, string> }[];
}

const invalid = (message: string): ProblemException =>
  new ProblemException(422, 'validation_failed', { detail: message, errors: [{ path: '/file', code: 'invalid_file', message }] });

function finish(headers: string[], rows: ParsedFile['rows']): ParsedFile {
  const clean = headers.map((h) => h.trim());
  if (clean.length === 0 || clean.every((h) => h === '')) throw invalid('The file has no header row.');
  const seen = new Set<string>();
  for (const h of clean) {
    if (h === '') continue;
    if (seen.has(h)) throw invalid(`The header "${h}" appears twice.`);
    seen.add(h);
  }
  return { headers: clean, rows: rows.filter((r) => Object.values(r.values).some((v) => v.trim() !== '')) };
}

/** Delimited text with quoted fields (commas and line breaks inside quotes, "" as an escaped quote), CRLF and a BOM. */
export function parseDelimited(text: string, delimiter: ',' | '\t'): ParsedFile {
  const src = text.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const pushField = () => { record.push(field); field = ''; };
  const pushRecord = () => { pushField(); records.push(record); record = []; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && delimiter === ',' && field === '') {
      quoted = true;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === '\n') {
      pushRecord();
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (quoted) throw invalid('A quoted field is not closed.');
  if (field !== '' || record.length > 0) pushRecord();
  const [headers, ...data] = records;
  if (!headers) throw invalid('The file is empty.');
  const rows = data.map((cells, i) => {
    const values: Record<string, string> = {};
    headers.forEach((h, j) => { if (h.trim() !== '') values[h.trim()] = cells[j] ?? ''; });
    return { row_no: i + 2, values };
  });
  return finish(headers, rows);
}

export function parseJsonRows(text: string): ParsedFile {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw invalid('The file is not valid JSON.');
  }
  if (!Array.isArray(data) || data.some((r) => r === null || typeof r !== 'object' || Array.isArray(r))) {
    throw invalid('JSON import expects an array of objects.');
  }
  const headers: string[] = [];
  for (const r of data as Record<string, unknown>[]) {
    for (const k of Object.keys(r)) if (!headers.includes(k)) headers.push(k);
  }
  const rows = (data as Record<string, unknown>[]).map((r, i) => {
    const values: Record<string, string> = {};
    for (const h of headers) {
      const v = r[h];
      values[h] = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    }
    return { row_no: i + 1, values };
  });
  return finish(headers, rows);
}

/** Rows of the first sheet of a workbook the isolated reader already extracted: no parse here. */
export function parseExtractedXlsxRows(read: ExcelReadWorkbook, maxRows: number): ParsedFile {
  const first = read.sheetNames[0];
  if (!first) throw invalid('The workbook has no sheet.');
  const wb = new OoxmlWorkbook(read);
  const sheet = wb.sheet(first, maxRows > 0 ? maxRows + 2 : Number.MAX_SAFE_INTEGER); // maxRows 0 = no cap
  if (!sheet) throw invalid('The first sheet could not be read.');
  const headerCells = sheet.rows.get(1) ?? new Map();
  const width = Math.max(0, ...[...headerCells.keys()].map((l) => [...l].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0)));
  const headers: string[] = [];
  for (let i = 1; i <= width; i++) {
    const c = headerCells.get(colLetter(i));
    headers.push(c && c.v !== null && !c.e ? String(c.v) : '');
  }
  const rows: ParsedFile['rows'] = [];
  for (const [rowNo, cells] of [...sheet.rows.entries()].sort((a, b) => a[0] - b[0])) {
    if (rowNo === 1) continue;
    const values: Record<string, string> = {};
    headers.forEach((h, j) => {
      if (h.trim() === '') return;
      const c = cells.get(colLetter(j + 1));
      values[h.trim()] = !c || c.v === null || c.e ? '' : String(c.v);
    });
    rows.push({ row_no: rowNo, values });
  }
  return finish(headers, rows);
}
