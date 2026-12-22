import { Buffer as NodeBuffer } from 'node:buffer';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { dateToSerial } from '../src/excel/excel-engine';
import {
  ExcelCellValueType,
  ExcelWorkbookModel,
  type ExcelCellModel,
  type ExcelModelCellValue,
  type ExcelModelFill,
  type ExcelWorksheetModel,
} from '../src/excel/excel-model';

/**
 * The test workbook helper: the internal engine's own model with the `xlsx.load` /
 * `xlsx.writeBuffer` face the suites were written against, so a test builds, fills and reopens
 * workbooks exactly as the product does — through the one engine, with no spreadsheet library.
 *
 * One deliberate difference from the product writer: a test fixture may hold a real formula or
 * error cell (to prove the reader reports or refuses it), while the engine writer refuses
 * formulas on purpose. `writeBuffer` therefore writes the workbook with the engine first —
 * formula cells standing as their cached result, error cells as their code — and then injects
 * the true `<f>` / `t="e"` cell XML into the sheet parts. The product path never does this:
 * a workbook the product writes holds values only.
 */

export type Worksheet = ExcelWorksheetModel;
export type CellValue = ExcelModelCellValue;
export type Buffer = NodeBuffer;
export type FillPattern = ExcelModelFill;
export const ValueType = ExcelCellValueType;
export type ValueType = ExcelCellValueType;

type Special =
  | { sheet: string; cell: ExcelCellModel; kind: 'formula'; formula: string; result: string | number | boolean | Date | null | undefined }
  | { sheet: string; cell: ExcelCellModel; kind: 'sharedFormula'; ref: string; result: string | number | boolean | Date | null | undefined }
  | { sheet: string; cell: ExcelCellModel; kind: 'error'; error: string };

const ERROR_CODES = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA', '#SPILL!', '#CALC!']);

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The cell XML for one formula/error fixture cell, keeping the style the engine wrote. */
function specialCellXml(special: Special, styleAttr: string): string {
  const ref = special.cell.address;
  if (special.kind === 'error') {
    return `<c r="${ref}"${styleAttr} t="e"><v>${esc(special.error)}</v></c>`;
  }
  const f = special.kind === 'formula'
    ? `<f>${esc(special.formula)}</f>`
    : `<f t="shared" ref="${esc(special.ref)}"/>`;
  const result = special.result;
  if (result === null || result === undefined) return `<c r="${ref}"${styleAttr}>${f}</c>`;
  if (typeof result === 'string') {
    const t = ERROR_CODES.has(result) ? 'e' : 'str';
    return `<c r="${ref}"${styleAttr} t="${t}">${f}<v>${esc(result)}</v></c>`;
  }
  if (typeof result === 'boolean') return `<c r="${ref}"${styleAttr} t="b">${f}<v>${result ? 1 : 0}</v></c>`;
  const serial = result instanceof Date ? dateToSerial(result) : result;
  return `<c r="${ref}"${styleAttr}>${f}<v>${serial}</v></c>`;
}

/** Sheet name -> sheet part, read from the package the engine just wrote (never assumed). */
function sheetParts(files: Record<string, Uint8Array>): Map<string, string> {
  const workbook = strFromU8(files['xl/workbook.xml'] as Uint8Array);
  const rels = strFromU8(files['xl/_rels/workbook.xml.rels'] as Uint8Array);
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/>/g)) {
    const attrs = m[1] as string;
    const id = /\bId="([^"]*)"/.exec(attrs)?.[1];
    const target = /\bTarget="([^"]*)"/.exec(attrs)?.[1];
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const parts = new Map<string, string>();
  for (const m of workbook.matchAll(/<sheet\b([^>]*)\/>/g)) {
    const attrs = m[1] as string;
    const name = /\bname="([^"]*)"/.exec(attrs)?.[1]
      ?.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const rid = /\br:id="([^"]*)"/.exec(attrs)?.[1];
    const part = rid ? targets.get(rid) : undefined;
    if (name && part) parts.set(name, part);
  }
  return parts;
}

const colOf = (ref: string): number => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
};

/** Replaces (or inserts) one cell element in a sheet part. */
function injectCell(xml: string, special: Special): string {
  const ref = special.cell.address;
  const existing = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`).exec(xml);
  if (existing) {
    const style = /\bs="(\d+)"/.exec(existing[1] as string)?.[1];
    return xml.replace(existing[0], specialCellXml(special, style ? ` s="${style}"` : ''));
  }
  // The cached result was empty and unstyled, so the engine wrote no cell: insert it in
  // column order inside its row, or as a new row at the end of the sheet data.
  const cellXml = specialCellXml(special, '');
  const rowNo = special.cell.row;
  const row = new RegExp(`<row r="${rowNo}"[^>]*>([\\s\\S]*?)</row>`).exec(xml);
  if (row) {
    const body = row[1] as string;
    let at = body.length;
    for (const m of body.matchAll(/<c r="([A-Z]+\d+)"/g)) {
      if (colOf(m[1] as string) > special.cell.col) { at = m.index as number; break; }
    }
    return xml.replace(row[0], row[0].replace(body, body.slice(0, at) + cellXml + body.slice(at)));
  }
  if (xml.includes('<sheetData/>')) return xml.replace('<sheetData/>', `<sheetData><row r="${rowNo}">${cellXml}</row></sheetData>`);
  return xml.replace('</sheetData>', `<row r="${rowNo}">${cellXml}</row></sheetData>`);
}

function writeWithSpecials(wb: Workbook): NodeBuffer {
  const specials: Special[] = [];
  for (const ws of wb.worksheets) {
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        const v = cell.value;
        if (v === null || typeof v !== 'object' || v instanceof Date) return;
        if ('formula' in v) specials.push({ sheet: ws.name, cell, kind: 'formula', formula: v.formula, result: v.result });
        else if ('sharedFormula' in v) specials.push({ sheet: ws.name, cell, kind: 'sharedFormula', ref: v.sharedFormula, result: v.result });
        else if ('error' in v) specials.push({ sheet: ws.name, cell, kind: 'error', error: v.error });
      });
    });
  }
  if (!specials.length) return wb.toBuffer();
  // Stand each special cell as its cached result (or error code) for the engine write, then
  // restore the fixture value: the workbook in memory is never changed by writing it.
  const held = specials.map((s) => s.cell.value);
  try {
    for (const s of specials) s.cell.value = s.kind === 'error' ? s.error : (s.result ?? null);
    const files = unzipSync(new Uint8Array(wb.toBuffer()));
    const parts = sheetParts(files);
    for (const s of specials) {
      const part = parts.get(s.sheet);
      if (!part || !files[part]) throw new Error(`test workbook helper: no sheet part for "${s.sheet}"`);
      files[part] = strToU8(injectCell(strFromU8(files[part] as Uint8Array), s));
    }
    return NodeBuffer.from(zipSync(files, { level: 6, mtime: new Date(Date.UTC(1980, 0, 1)) }));
  } finally {
    specials.forEach((s, i) => { s.cell.value = held[i] as ExcelModelCellValue; });
  }
}

export class Workbook extends ExcelWorkbookModel {
  /** Visits every sheet in order, as the suites read a reopened workbook. */
  eachSheet(callback: (worksheet: Worksheet, sheetId: number) => void): void {
    this.worksheets.forEach((ws, i) => callback(ws, i + 1));
  }
  readonly xlsx = {
    /** Parses through the one reader (formula cells reported, never evaluated) into this workbook. */
    load: async (data: NodeBuffer | Uint8Array | ArrayBuffer): Promise<Workbook> => {
      const buf = NodeBuffer.isBuffer(data)
        ? data
        : data instanceof ArrayBuffer ? NodeBuffer.from(data) : NodeBuffer.from(data.buffer, data.byteOffset, data.byteLength);
      this.loadFromBuffer(buf);
      return this;
    },
    /** Serialises through the one writer; formula/error fixture cells are injected as true XML. */
    writeBuffer: async (): Promise<ArrayBuffer> => {
      const buf = writeWithSpecials(this);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    },
  };
}
