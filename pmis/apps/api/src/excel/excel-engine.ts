import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { explainUnreadable, guardXlsx, isAllowedXlsxPart, normalizeSpreadsheetPrefixes, type GuardLimits } from '../imports/xlsx-guard';

/** Why a workbook could not be read, worded for the uploader; computed wherever the parse ran (the isolated reader). */
export const explainUnreadableWorkbook = explainUnreadable;

/**
 * The one spreadsheet engine of the product: it writes and reads .xlsx (OOXML) workbooks for templates, import,
 * export and reports, with no external spreadsheet library. fflate is used for zip compression only; every XML
 * part is built and parsed here. It grows out of the partial internal OOXML reader that the legacy Master import
 * already used (master-import/ooxml-reader now delegates to this engine and keeps its old shape for that import).
 *
 * Writer: a very-hidden identity sheet plus custom document properties, workbook structure protection and sheet
 * protection on every sheet, drop-down lists (values may come from settings; they are written to a very-hidden
 * lists sheet and referenced), styles, number formats, dates, Arabic text and right-to-left sheets, merged
 * cells, auto-filter, freeze panes, print setup, rich text and hyperlinks. Text is always written as a text
 * cell, never as a formula, so a value starting with "=" stays text.
 *
 * Reader: values only. Formulas, macros, embedded objects, external links and any package part or sheet element
 * the engine does not know are refused, never evaluated and never silently dropped. The one explicit exception
 * is the legacy Master comparison mode, which reports a formula cell with the value the file cached for it
 * (compared, never written) and tolerates the inert parts a real Master carries (tables, drawings, media).
 */

type ExcelScalar = string | number | boolean | Date | null;

interface ExcelFont {
  name?: string;
  /** Complex-script (Arabic) typeface for rich-text runs. */
  complexName?: string;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean | 'single' | 'double' | 'singleAccounting' | 'doubleAccounting';
  strike?: boolean;
  color?: string;
  vertAlign?: 'baseline' | 'superscript' | 'subscript';
  /** Font charset, for example 178 for Arabic. */
  charset?: number;
}

interface ExcelFill {
  pattern?: 'none' | 'solid' | 'gray125' | 'gray0625' | 'darkGray' | 'mediumGray' | 'lightGray' | 'darkHorizontal' | 'darkVertical' | 'darkDown' | 'darkUp' | 'darkGrid' | 'darkTrellis' | 'lightHorizontal' | 'lightVertical' | 'lightDown' | 'lightUp' | 'lightGrid' | 'lightTrellis';
  fgColor?: string;
  bgColor?: string;
}

interface ExcelBorderSide {
  style?: 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted' | 'double' | 'hair' | 'mediumDashed' | 'dashDot' | 'mediumDashDot' | 'dashDotDot' | 'mediumDashDotDot' | 'slantDashDot';
  color?: string;
}

interface ExcelBorder {
  top?: ExcelBorderSide;
  left?: ExcelBorderSide;
  bottom?: ExcelBorderSide;
  right?: ExcelBorderSide;
  diagonal?: ExcelBorderSide;
  diagonalUp?: boolean;
  diagonalDown?: boolean;
}

interface ExcelAlignment {
  horizontal?: 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed';
  vertical?: 'top' | 'center' | 'bottom' | 'justify' | 'distributed';
  wrapText?: boolean;
  shrinkToFit?: boolean;
  indent?: number;
  textRotation?: number;
  /** 0 context, 1 left-to-right, 2 right-to-left (Arabic). */
  readingOrder?: 0 | 1 | 2;
}

interface ExcelStyle {
  font?: ExcelFont;
  fill?: ExcelFill;
  border?: ExcelBorder;
  alignment?: ExcelAlignment;
  /** Number format code, for example 'yyyy-mm-dd', '#,##0.00', '0.00%', '@' for text. */
  numFmt?: string;
  /** Cell lock state under sheet protection. Cells are locked unless locked is false. */
  locked?: boolean;
  /** Hide the cell content in the formula bar under sheet protection. */
  hidden?: boolean;
  quotePrefix?: boolean;
}

interface ExcelRichRun {
  text: string;
  font?: ExcelFont;
}

interface ExcelCellObject {
  value?: ExcelScalar;
  richText?: ExcelRichRun[];
  /** External http/https/mailto/tel link, or an internal location such as "#Data!A1". */
  hyperlink?: string;
  tooltip?: string;
  style?: ExcelStyle;
}

export type ExcelCellInput = ExcelScalar | ExcelCellObject | undefined;

interface ExcelRow {
  cells: ExcelCellInput[];
  height?: number;
  hidden?: boolean;
  outlineLevel?: number;
  style?: ExcelStyle;
}

export type ExcelRowInput = ExcelCellInput[] | ExcelRow;

interface ExcelColumn {
  width?: number;
  hidden?: boolean;
  outlineLevel?: number;
  style?: ExcelStyle;
  bestFit?: boolean;
}

/** What a protected sheet still allows. Everything not allowed here is refused by the spreadsheet program. */
interface ExcelSheetProtection {
  password?: string;
  allowSelectLockedCells?: boolean;
  allowSelectUnlockedCells?: boolean;
  allowFormatCells?: boolean;
  allowFormatColumns?: boolean;
  allowFormatRows?: boolean;
  allowInsertColumns?: boolean;
  allowInsertRows?: boolean;
  allowInsertHyperlinks?: boolean;
  allowDeleteColumns?: boolean;
  allowDeleteRows?: boolean;
  allowSort?: boolean;
  allowAutoFilter?: boolean;
  allowPivotTables?: boolean;
  allowEditObjects?: boolean;
  allowEditScenarios?: boolean;
}

export interface ExcelValidation {
  /** Cell range, for example "B2:B500". */
  range: string;
  type: 'list' | 'whole' | 'decimal' | 'date' | 'time' | 'textLength';
  /** List values, typically taken from settings. Written to the very-hidden lists sheet and referenced. */
  values?: (string | number)[];
  /** List source range instead of values, for example "Lists!$A$2:$A$9". */
  sourceRange?: string;
  operator?: 'between' | 'notBetween' | 'equal' | 'notEqual' | 'greaterThan' | 'lessThan' | 'greaterThanOrEqual' | 'lessThanOrEqual';
  /** Bounds for whole/decimal/date/time/textLength: numbers, or dates for type date. */
  min?: number | Date;
  max?: number | Date;
  allowBlank?: boolean;
  showDropDown?: boolean;
  promptTitle?: string;
  prompt?: string;
  errorTitle?: string;
  error?: string;
  errorStyle?: 'stop' | 'warning' | 'information';
}

interface ExcelConditionalFormat {
  range: string;
  operator: 'between' | 'notBetween' | 'equal' | 'notEqual' | 'greaterThan' | 'lessThan' | 'greaterThanOrEqual' | 'lessThanOrEqual';
  value: number;
  value2?: number;
  style: ExcelStyle;
}

interface ExcelPrintSetup {
  orientation?: 'portrait' | 'landscape';
  /** Excel paper size code: 9 is A4, 1 is Letter. */
  paperSize?: number;
  fitToPage?: boolean;
  fitToWidth?: number;
  fitToHeight?: number;
  scale?: number;
  printArea?: string;
  printTitlesRows?: string;
  printTitlesCols?: string;
  horizontalCentered?: boolean;
  verticalCentered?: boolean;
  gridLines?: boolean;
  headings?: boolean;
  margins?: { left?: number; right?: number; top?: number; bottom?: number; header?: number; footer?: number };
  header?: string;
  footer?: string;
  firstHeader?: string;
  firstFooter?: string;
  evenHeader?: string;
  evenFooter?: string;
  differentFirst?: boolean;
  differentOddEven?: boolean;
  rowBreaks?: number[];
  colBreaks?: number[];
}

export interface ExcelSheet {
  name: string;
  state?: 'visible' | 'hidden' | 'veryHidden';
  tabColor?: string;
  /** Right-to-left sheet view for Arabic workbooks. */
  rightToLeft?: boolean;
  showGridLines?: boolean;
  zoom?: number;
  freeze?: { x?: number; y?: number };
  selection?: string;
  defaultColWidth?: number;
  defaultRowHeight?: number;
  columns?: ExcelColumn[];
  rows: Iterable<ExcelRowInput>;
  merges?: string[];
  autoFilter?: string;
  validations?: ExcelValidation[];
  conditionalFormats?: ExcelConditionalFormat[];
  print?: ExcelPrintSetup;
  /** Sheet protection; false disables it for this sheet only. Default: protected. */
  protection?: ExcelSheetProtection | false;
  outlineSummaryBelow?: boolean;
}

export interface ExcelWorkbookInput {
  sheets: ExcelSheet[];
  creator?: string;
  lastModifiedBy?: string;
  title?: string;
  subject?: string;
  keywords?: string;
  category?: string;
  description?: string;
  company?: string;
  created?: Date;
  modified?: Date;
  /**
   * Workbook identity: entries are written to a very-hidden identity sheet and to the custom document
   * properties, so a returned template can be recognised and checked. It is tamper-evident, not encryption.
   */
  identity?: Record<string, string | number | boolean>;
  identitySheetName?: string;
  listsSheetName?: string;
  protection?: {
    /** Protect the workbook structure (sheets cannot be added, moved, renamed or unhidden). Default true. */
    structure?: boolean;
    windows?: boolean;
    /** Password for structure and, unless a sheet sets its own, every sheet. */
    password?: string;
    /** Protect every sheet that does not opt out. Default true. */
    sheets?: boolean;
  };
  activeSheet?: number;
  /** 'shared' (default) deduplicates text; 'inline' keeps text in the sheet for very large exports. */
  stringMode?: 'shared' | 'inline';
}

export type ExcelErrorCode =
  | 'invalid_input' | 'not_xlsx' | 'macros_not_allowed' | 'size_or_rows_exceeded'
  | 'formula_not_allowed' | 'unknown_part' | 'unknown_element' | 'external_link' | 'invalid_xml';

export class ExcelEngineError extends Error {
  constructor(readonly code: ExcelErrorCode, message: string) {
    super(message);
    this.name = 'ExcelEngineError';
  }
}

const invalid = (message: string): never => {
  throw new ExcelEngineError('invalid_input', message);
};

const MAX_ROW = 1048576;
const MAX_COL = 16384;
const MAX_CELL_TEXT = 32767;

export const colIndex = (letters: string): number =>
  [...letters.toUpperCase()].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);

export const colLetter = (index: number): string => {
  let s = '';
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

const cellRef = (row: number, col: number): string => `${colLetter(col)}${row}`;

function parseCellRef(ref: string): { row: number; col: number } {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return invalid(`invalid cell reference "${ref}"`);
  const col = colIndex(m[1] as string);
  const row = Number(m[2]);
  if (col < 1 || col > MAX_COL || row < 1 || row > MAX_ROW) invalid(`cell reference out of range "${ref}"`);
  return { row, col };
}

function parseRange(range: string): { from: { row: number; col: number }; to: { row: number; col: number } } {
  const parts = range.trim().split(':');
  if (parts.length === 1) {
    const at = parseCellRef(parts[0] as string);
    return { from: at, to: at };
  }
  if (parts.length !== 2) invalid(`invalid range "${range}"`);
  const a = parseCellRef(parts[0] as string);
  const b = parseCellRef(parts[1] as string);
  return {
    from: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
    to: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
  };
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    .replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');

const escText = (s: string): string => esc(s).replace(/\r\n?/g, '\n');

function checkText(s: string, what: string): string {
  if (s.length > MAX_CELL_TEXT) invalid(`${what} is longer than ${MAX_CELL_TEXT} characters`);
  // eslint-disable-next-line no-control-regex -- control characters are the point of this check
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\uFFFE\uFFFF]/.test(s)) invalid(`${what} contains characters a spreadsheet cell cannot hold`);
  return s;
}

const argb = (color: string | undefined): string | undefined => {
  if (!color) return undefined;
  const c = color.replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{6}$/.test(c)) return `FF${c}`;
  if (/^[0-9A-F]{8}$/.test(c)) return c;
  return invalid(`invalid colour "${color}"`);
};

/** Excel serial for a date in the 1900 date system, keeping the time of day. */
export function dateToSerial(d: Date): number {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) invalid('invalid date value');
  const serial = (d.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
  // Excel counts a fictitious 1900-02-29 as serial 60; real dates before 1900-03-01 sit one lower.
  const adjusted = serial < 61 ? serial - 1 : serial;
  if (adjusted < 1 || adjusted > 2958465) invalid('date value is outside the spreadsheet date range');
  return adjusted;
}

function serialToDate(serial: number, date1904 = false): Date {
  if (date1904) return new Date(Date.UTC(1904, 0, 1) + serial * 86400000);
  const adjusted = serial < 60 ? serial + 1 : serial;
  return new Date(Date.UTC(1899, 11, 30) + adjusted * 86400000);
}

/* ------------------------------------------------------------------ styles */

const BUILTIN_NUM_FMTS = new Map<string, number>([
  ['General', 0], ['0', 1], ['0.00', 2], ['#,##0', 3], ['#,##0.00', 4], ['0%', 9], ['0.00%', 10],
  ['0.00E+00', 11], ['# ?/?', 12], ['# ??/??', 13], ['mm-dd-yy', 14], ['d-mmm-yy', 15], ['d-mmm', 16],
  ['mmm-yy', 17], ['h:mm AM/PM', 18], ['h:mm:ss AM/PM', 19], ['h:mm', 20], ['h:mm:ss', 21],
  ['m/d/yy h:mm', 22], ['#,##0 ;(#,##0)', 37], ['#,##0 ;[Red](#,##0)', 38], ['#,##0.00;(#,##0.00)', 39],
  ['#,##0.00;[Red](#,##0.00)', 40], ['mm:ss', 45], ['[h]:mm:ss', 46], ['mmss.0', 47], ['##0.0E+0', 48], ['@', 49],
]);

class StyleBook {
  private fonts: string[] = [];
  private fontIds = new Map<string, number>();
  private fills: string[] = [];
  private fillIds = new Map<string, number>();
  private borders: string[] = [];
  private borderIds = new Map<string, number>();
  private numFmts: { id: number; code: string }[] = [];
  private numFmtIds = new Map<string, number>();
  private xfs: string[] = [];
  private xfIds = new Map<string, number>();
  private dxfs: string[] = [];
  private dxfIds = new Map<string, number>();

  constructor() {
    this.fontId(undefined);
    this.fillId(undefined);
    this.fillXml('<fill><patternFill patternType="gray125"/></fill>');
    this.borderId(undefined);
    this.xfId(undefined);
  }

  private fontXml(font: ExcelFont | undefined): string {
    const f = font ?? {};
    if (f.size !== undefined && (!Number.isFinite(f.size) || f.size < 1 || f.size > 409)) invalid(`invalid font size ${f.size}`);
    if (f.charset !== undefined && (!Number.isInteger(f.charset) || f.charset < 0 || f.charset > 255)) invalid(`invalid font charset ${f.charset}`);
    let x = '<font>';
    x += `<name val="${esc(f.name ?? f.complexName ?? 'Calibri')}"/>`;
    if (f.charset !== undefined) x += `<charset val="${f.charset}"/>`;
    x += '<family val="2"/>';
    if (f.bold) x += '<b/>';
    if (f.italic) x += '<i/>';
    if (f.strike) x += '<strike/>';
    const color = argb(f.color);
    if (color) x += `<color rgb="${color}"/>`;
    x += `<sz val="${f.size ?? 11}"/>`;
    if (f.underline) x += `<u${f.underline === true || f.underline === 'single' ? '' : ` val="${f.underline}"`}/>`;
    if (f.vertAlign && f.vertAlign !== 'baseline') x += `<vertAlign val="${f.vertAlign}"/>`;
    return `${x}</font>`;
  }

  private fontId(font: ExcelFont | undefined): number {
    const xml = this.fontXml(font);
    let id = this.fontIds.get(xml);
    if (id === undefined) {
      id = this.fonts.length;
      this.fonts.push(xml);
      this.fontIds.set(xml, id);
    }
    return id;
  }

  private fillXml(xml: string): number {
    let id = this.fillIds.get(xml);
    if (id === undefined) {
      id = this.fills.length;
      this.fills.push(xml);
      this.fillIds.set(xml, id);
    }
    return id;
  }

  private fillId(fill: ExcelFill | undefined): number {
    if (!fill || !fill.pattern || fill.pattern === 'none') return this.fillXml('<fill><patternFill patternType="none"/></fill>');
    const fg = argb(fill.fgColor);
    const bg = argb(fill.bgColor);
    return this.fillXml(
      `<fill><patternFill patternType="${fill.pattern}">${fg ? `<fgColor rgb="${fg}"/>` : ''}${bg ? `<bgColor rgb="${bg}"/>` : ''}</patternFill></fill>`,
    );
  }

  private sideXml(tag: string, side: ExcelBorderSide | undefined): string {
    if (!side?.style) return `<${tag}/>`;
    const color = argb(side.color);
    return `<${tag} style="${side.style}">${color ? `<color rgb="${color}"/>` : '<color auto="1"/>'}</${tag}>`;
  }

  private borderId(border: ExcelBorder | undefined): number {
    const b = border ?? {};
    const xml = `<border${b.diagonalUp ? ' diagonalUp="1"' : ''}${b.diagonalDown ? ' diagonalDown="1"' : ''}>` +
      this.sideXml('left', b.left) + this.sideXml('right', b.right) + this.sideXml('top', b.top) +
      this.sideXml('bottom', b.bottom) + this.sideXml('diagonal', b.diagonal) + '</border>';
    let id = this.borderIds.get(xml);
    if (id === undefined) {
      id = this.borders.length;
      this.borders.push(xml);
      this.borderIds.set(xml, id);
    }
    return id;
  }

  private numFmtId(code: string | undefined): number {
    if (!code || code === 'General') return 0;
    const builtin = BUILTIN_NUM_FMTS.get(code);
    if (builtin !== undefined) return builtin;
    let id = this.numFmtIds.get(code);
    if (id === undefined) {
      id = 164 + this.numFmts.length;
      this.numFmts.push({ id, code });
      this.numFmtIds.set(code, id);
    }
    return id;
  }

  private alignmentXml(a: ExcelAlignment | undefined): string {
    if (!a) return '';
    if (a.indent !== undefined && (!Number.isInteger(a.indent) || a.indent < 0 || a.indent > 250)) invalid(`invalid indent ${a.indent}`);
    if (a.textRotation !== undefined && a.textRotation !== 255 &&
      (!Number.isInteger(a.textRotation) || a.textRotation < -90 || a.textRotation > 90)) invalid(`invalid text rotation ${a.textRotation}`);
    const attrs: string[] = [];
    if (a.horizontal) attrs.push(`horizontal="${a.horizontal}"`);
    if (a.vertical) attrs.push(`vertical="${a.vertical}"`);
    if (a.wrapText) attrs.push('wrapText="1"');
    if (a.shrinkToFit) attrs.push('shrinkToFit="1"');
    if (a.indent) attrs.push(`indent="${a.indent}"`);
    if (a.textRotation) attrs.push(`textRotation="${a.textRotation}"`);
    if (a.readingOrder) attrs.push(`readingOrder="${a.readingOrder}"`);
    return attrs.length ? `<alignment ${attrs.join(' ')}/>` : '';
  }

  xfId(style: ExcelStyle | undefined, dateDefault = false): number {
    const s: ExcelStyle = { ...(style ?? {}) };
    if (dateDefault && !s.numFmt) s.numFmt = 'yyyy-mm-dd';
    const numFmtId = this.numFmtId(s.numFmt);
    const fontId = this.fontId(s.font);
    const fillId = this.fillId(s.fill);
    const borderId = this.borderId(s.border);
    const alignment = this.alignmentXml(s.alignment);
    const protection = s.locked === false || s.hidden
      ? `<protection${s.locked === false ? ' locked="0"' : ''}${s.hidden ? ' hidden="1"' : ''}/>`
      : '';
    const xml = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
      `${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${fillId > 1 ? ' applyFill="1"' : ''}` +
      `${borderId ? ' applyBorder="1"' : ''}${alignment ? ' applyAlignment="1"' : ''}${protection ? ' applyProtection="1"' : ''}` +
      `${s.quotePrefix ? ' quotePrefix="1"' : ''}>${alignment}${protection}</xf>`;
    let id = this.xfIds.get(xml);
    if (id === undefined) {
      id = this.xfs.length;
      this.xfs.push(xml);
      this.xfIds.set(xml, id);
    }
    return id;
  }

  dxfId(style: ExcelStyle): number {
    const xml = `<dxf>${style.font ? this.fontXml(style.font) : ''}` +
      `${style.fill ? `<fill><patternFill>${argb(style.fill.fgColor) ? `<bgColor rgb="${argb(style.fill.fgColor)}"/>` : ''}</patternFill></fill>` : ''}` +
      `${style.numFmt ? `<numFmt numFmtId="${this.numFmtId(style.numFmt)}" formatCode="${esc(style.numFmt)}"/>` : ''}</dxf>`;
    let id = this.dxfIds.get(xml);
    if (id === undefined) {
      id = this.dxfs.length;
      this.dxfs.push(xml);
      this.dxfIds.set(xml, id);
    }
    return id;
  }

  xml(): string {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (this.numFmts.length
        ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((n) => `<numFmt numFmtId="${n.id}" formatCode="${esc(n.code)}"/>`).join('')}</numFmts>`
        : '') +
      `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join('')}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join('')}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      (this.dxfs.length ? `<dxfs count="${this.dxfs.length}">${this.dxfs.join('')}</dxfs>` : '') +
      '<tableStyles count="0" defaultTableStyle="TableStyleMedium2"/></styleSheet>';
  }
}

/* ------------------------------------------------------------------ writer */

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

function checkSheetName(name: string): string {
  checkText(name, 'sheet name');
  if (!name || name.length > 31 || /[[\]:*?/\\]/.test(name) || name.startsWith("'") || name.endsWith("'") || name.toLowerCase() === 'history') {
    invalid(`invalid sheet name "${name}"`);
  }
  return name;
}

const quoteSheet = (name: string): string => `'${name.replace(/'/g, "''")}'`;

/** The spreadsheet password hash (SHA-512, salted and spun) used by sheet and workbook protection. */
function protectionHash(password: string): { hashValue: string; saltValue: string; spinCount: number } {
  const salt = randomBytes(16);
  const spinCount = 100000;
  let hash = createHash('sha512').update(salt).update(Buffer.from(password, 'utf16le')).digest();
  for (let i = 0; i < spinCount; i++) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32LE(i);
    hash = createHash('sha512').update(hash).update(counter).digest();
  }
  return { hashValue: hash.toString('base64'), saltValue: salt.toString('base64'), spinCount };
}

function passwordAttrs(password: string | undefined): string {
  if (!password) return '';
  const h = protectionHash(password);
  return ` algorithmName="SHA-512" hashValue="${h.hashValue}" saltValue="${h.saltValue}" spinCount="${h.spinCount}"`;
}

function sheetProtectionXml(p: ExcelSheetProtection, precomputedPasswordAttrs?: string): string {
  // Each attribute below names a refused action: 1 refuses it, 0 allows it.
  const refused: [string, boolean | undefined][] = [
    ['formatCells', p.allowFormatCells], ['formatColumns', p.allowFormatColumns], ['formatRows', p.allowFormatRows],
    ['insertColumns', p.allowInsertColumns], ['insertRows', p.allowInsertRows], ['insertHyperlinks', p.allowInsertHyperlinks],
    ['deleteColumns', p.allowDeleteColumns], ['deleteRows', p.allowDeleteRows],
    ['selectLockedCells', p.allowSelectLockedCells ?? true], ['selectUnlockedCells', p.allowSelectUnlockedCells ?? true],
    ['sort', p.allowSort], ['autoFilter', p.allowAutoFilter], ['pivotTables', p.allowPivotTables],
  ];
  const attrs = refused.map(([name, allow]) => `${name}="${allow ? 0 : 1}"`).join(' ');
  return `<sheetProtection sheet="1" objects="${p.allowEditObjects ? 0 : 1}" scenarios="${p.allowEditScenarios ? 0 : 1}" ${attrs}${precomputedPasswordAttrs ?? passwordAttrs(p.password)}/>`;
}

class SharedStrings {
  private ids = new Map<string, number>();
  private items: string[] = [];
  count = 0;

  add(xml: string): number {
    this.count++;
    let id = this.ids.get(xml);
    if (id === undefined) {
      id = this.items.length;
      this.items.push(xml);
      this.ids.set(xml, id);
    }
    return id;
  }

  xml(): string {
    return `${XML_DECL}<sst xmlns="${MAIN_NS}" count="${this.count}" uniqueCount="${this.items.length}">${this.items.join('')}</sst>`;
  }

  get size(): number {
    return this.items.length;
  }
}

function richRunXml(run: ExcelRichRun): string {
  checkText(run.text, 'rich text run');
  const f = run.font ?? {};
  let rPr = '';
  if (f.name || f.complexName) rPr += `<rFont val="${esc(f.complexName ?? f.name ?? 'Calibri')}"/>`;
  if (f.charset !== undefined) rPr += `<charset val="${f.charset}"/>`;
  if (f.bold) rPr += '<b/>';
  if (f.italic) rPr += '<i/>';
  if (f.strike) rPr += '<strike/>';
  const color = argb(f.color);
  if (color) rPr += `<color rgb="${color}"/>`;
  if (f.size) rPr += `<sz val="${f.size}"/>`;
  if (f.underline) rPr += `<u${f.underline === true || f.underline === 'single' ? '' : ` val="${f.underline}"`}/>`;
  if (f.vertAlign && f.vertAlign !== 'baseline') rPr += `<vertAlign val="${f.vertAlign}"/>`;
  const preserve = /^\s|\s$/.test(run.text) ? ' xml:space="preserve"' : '';
  return `<r>${rPr ? `<rPr>${rPr}</rPr>` : ''}<t${preserve}>${escText(run.text)}</t></r>`;
}

const plainTextXml = (text: string): string =>
  `<si><t${/^\s|\s$/.test(text) ? ' xml:space="preserve"' : ''}>${escText(text)}</t></si>`;

interface PreparedSheet {
  sheet: ExcelSheet;
  rows: ExcelRow[];
  hyperlinks: { ref: string; target?: string; location?: string; tooltip?: string }[];
  maxRow: number;
  maxCol: number;
}

/** A reference the writer may emit: a plain range, optionally qualified by a sheet of this workbook. Never external. */
function checkLocalRef(ref: string, what: string): string {
  // An inline list literal ("cw,te,both,none") is a self-contained drop-down source, never a reference.
  if (/^"[^"]*"$/.test(ref)) return ref;
  if (/[[\]]/.test(ref) || /^\s*(https?|file|ftp):/i.test(ref)) invalid(`${what} "${ref}" points outside this workbook`);
  const bang = ref.lastIndexOf('!');
  const rangePart = bang >= 0 ? ref.slice(bang + 1) : ref;
  if (bang >= 0 && !ref.slice(0, bang).replace(/^'|'$/g, '').trim()) invalid(`${what} "${ref}" has no sheet name`);
  parseRange(rangePart.replace(/\$/g, ''));
  return ref;
}

function prepareSheets(input: ExcelWorkbookInput): PreparedSheet[] {
  // Clone so resolving list ranges never mutates (or crashes on) the caller's input object.
  const sheets: ExcelSheet[] = input.sheets.map((sheet) => ({
    ...sheet,
    validations: sheet.validations?.map((v) => ({ ...v, values: v.values ? [...v.values] : undefined })),
  }));
  if (!sheets.length) invalid('a workbook needs at least one sheet');
  if (sheets.length > 250) invalid('a workbook holds at most 250 sheets here');

  // Drop-down values (from settings) live on one very-hidden lists sheet, referenced by the validations.
  const listColumns: (string | number)[][] = [];
  const listRange = new Map<string, string>();
  for (const sheet of sheets) {
    for (const v of sheet.validations ?? []) {
      if (v.type !== 'list' || !v.values) continue;
      if (!v.values.length) invalid(`list validation on ${sheet.name}!${v.range} has no values`);
      for (const value of v.values) {
        if (typeof value === 'string') checkText(value, `list value on ${sheet.name}!${v.range}`);
        else if (!Number.isFinite(value)) invalid(`list validation on ${sheet.name}!${v.range} holds a non-finite number`);
      }
      const key = JSON.stringify(v.values);
      if (!listRange.has(key)) {
        listColumns.push(v.values);
        const col = colLetter(listColumns.length);
        listRange.set(key, `${quoteSheet(input.listsSheetName ?? '_lists')}!$${col}$1:$${col}$${v.values.length}`);
      }
      v.sourceRange = listRange.get(key);
    }
  }
  if (listColumns.length) {
    const height = Math.max(...listColumns.map((c) => c.length));
    const rows: ExcelRowInput[] = [];
    for (let r = 0; r < height; r++) rows.push(listColumns.map((c) => c[r] ?? null));
    sheets.push({
      name: input.listsSheetName ?? '_lists', state: 'veryHidden', rows,
      columns: listColumns.map(() => ({ width: 24 })),
    });
  }
  if (input.identity && Object.keys(input.identity).length) {
    sheets.push({
      name: input.identitySheetName ?? '_identity', state: 'veryHidden',
      rows: Object.entries(input.identity).map(([k, v]) => [k, typeof v === 'boolean' ? String(v) : v]),
      columns: [{ width: 28 }, { width: 48 }],
    });
  }

  const names = new Set<string>();
  for (const s of sheets) {
    checkSheetName(s.name);
    const key = s.name.toLowerCase();
    if (names.has(key)) invalid(`duplicate sheet name "${s.name}"`);
    names.add(key);
  }
  if (!sheets.some((s) => (s.state ?? 'visible') === 'visible')) invalid('a workbook needs at least one visible sheet');

  return sheets.map((sheet) => {
    const rows: ExcelRow[] = [];
    const hyperlinks: PreparedSheet['hyperlinks'] = [];
    let maxCol = 0;
    for (const rowInput of sheet.rows) {
      if (rows.length >= MAX_ROW) invalid(`sheet "${sheet.name}" has too many rows`);
      const row: ExcelRow = Array.isArray(rowInput) ? { cells: rowInput } : rowInput;
      if (row.cells.length > MAX_COL) invalid(`sheet "${sheet.name}" row ${rows.length + 1} has too many columns`);
      maxCol = Math.max(maxCol, row.cells.length);
      row.cells.forEach((cell, i) => {
        if (cell && typeof cell === 'object' && !(cell instanceof Date) && cell.hyperlink) {
          const link = cell.hyperlink;
          if (link.startsWith('#')) {
            if (/[[\]]/.test(link)) invalid(`hyperlink "${link}" points outside this workbook`);
            hyperlinks.push({ ref: cellRef(rows.length + 1, i + 1), location: link.slice(1), tooltip: cell.tooltip });
          }
          else if (/^(https?|mailto|tel):/i.test(link)) hyperlinks.push({ ref: cellRef(rows.length + 1, i + 1), target: link, tooltip: cell.tooltip });
          else invalid(`hyperlink "${link}" is not an allowed link`);
        }
      });
      rows.push(row);
    }
    const merges = sheet.merges ?? [];
    const seen = new Set<string>();
    for (const merge of merges) {
      const { from, to } = parseRange(merge);
      if (from.row === to.row && from.col === to.col) invalid(`merge "${merge}" covers one cell`);
      for (let r = from.row; r <= to.row; r++) {
        for (let c = from.col; c <= to.col; c++) {
          const key = `${r}:${c}`;
          if (seen.has(key)) invalid(`merge "${merge}" overlaps another merge`);
          seen.add(key);
        }
      }
      maxCol = Math.max(maxCol, to.col);
    }
    if (sheet.autoFilter) parseRange(sheet.autoFilter);
    if (sheet.selection) parseRange(sheet.selection);
    for (const v of sheet.validations ?? []) {
      parseRange(v.range);
      if (v.type === 'list' && v.sourceRange && !v.values) checkLocalRef(v.sourceRange, `list source on ${sheet.name}!${v.range}`);
      if (v.type !== 'list') {
        const lo = v.min instanceof Date ? v.min.getTime() : v.min;
        const hi = v.max instanceof Date ? v.max.getTime() : v.max;
        if (lo !== undefined && !Number.isFinite(lo)) invalid(`validation ${sheet.name}!${v.range} has a non-finite minimum`);
        if (hi !== undefined && !Number.isFinite(hi)) invalid(`validation ${sheet.name}!${v.range} has a non-finite maximum`);
        if (lo !== undefined && hi !== undefined && lo > hi) invalid(`validation ${sheet.name}!${v.range} has minimum above maximum`);
        if (v.type === 'textLength' && ((lo !== undefined && (!Number.isInteger(lo) || lo < 0)) ||
          (hi !== undefined && (!Number.isInteger(hi) || hi < 0)))) invalid(`validation ${sheet.name}!${v.range} text length must be a whole number of characters`);
      }
    }
    for (const cf of sheet.conditionalFormats ?? []) {
      parseRange(cf.range);
      if (!Number.isFinite(cf.value) || (cf.value2 !== undefined && !Number.isFinite(cf.value2))) {
        invalid(`conditional format ${sheet.name}!${cf.range} holds a non-finite value`);
      }
      if ((cf.operator === 'between' || cf.operator === 'notBetween') && cf.value2 === undefined) {
        invalid(`conditional format ${sheet.name}!${cf.range} needs a second value`);
      }
    }
    const bad = (cond: boolean, what: string): void => { if (cond) invalid(`sheet "${sheet.name}" ${what}`); };
    bad(sheet.defaultColWidth !== undefined && (!Number.isFinite(sheet.defaultColWidth) || sheet.defaultColWidth <= 0 || sheet.defaultColWidth > 255), 'has an invalid default column width');
    bad(sheet.defaultRowHeight !== undefined && (!Number.isFinite(sheet.defaultRowHeight) || sheet.defaultRowHeight <= 0 || sheet.defaultRowHeight > 409.5), 'has an invalid default row height');
    bad(sheet.zoom !== undefined && !Number.isFinite(sheet.zoom), 'has an invalid zoom');
    bad(sheet.freeze !== undefined && ((sheet.freeze.x !== undefined && (!Number.isInteger(sheet.freeze.x) || sheet.freeze.x < 0 || sheet.freeze.x >= MAX_COL)) ||
      (sheet.freeze.y !== undefined && (!Number.isInteger(sheet.freeze.y) || sheet.freeze.y < 0 || sheet.freeze.y >= MAX_ROW))), 'has an invalid freeze pane');
    for (const col of sheet.columns ?? []) {
      bad(col.width !== undefined && (!Number.isFinite(col.width) || col.width < 0 || col.width > 255), 'has an invalid column width');
      bad(col.outlineLevel !== undefined && (!Number.isInteger(col.outlineLevel) || col.outlineLevel < 0 || col.outlineLevel > 7), 'has an invalid column outline level');
    }
    for (const row of rows) {
      bad(row.height !== undefined && (!Number.isFinite(row.height) || row.height < 0 || row.height > 409.5), 'has an invalid row height');
      bad(row.outlineLevel !== undefined && (!Number.isInteger(row.outlineLevel) || row.outlineLevel < 0 || row.outlineLevel > 7), 'has an invalid row outline level');
    }
    const print = sheet.print ?? {};
    if (print.printArea) for (const area of print.printArea.split(',')) checkLocalRef(area.trim(), `print area on ${sheet.name}`);
    bad(print.paperSize !== undefined && (!Number.isInteger(print.paperSize) || print.paperSize < 1), 'has an invalid paper size');
    bad(print.scale !== undefined && (!Number.isFinite(print.scale) || print.scale < 10 || print.scale > 400), 'has an invalid print scale');
    bad((print.fitToWidth !== undefined && (!Number.isInteger(print.fitToWidth) || print.fitToWidth < 0)) ||
      (print.fitToHeight !== undefined && (!Number.isInteger(print.fitToHeight) || print.fitToHeight < 0)), 'has invalid fit-to-page dimensions');
    for (const margin of Object.values(print.margins ?? {})) {
      bad(margin !== undefined && (!Number.isFinite(margin) || margin < 0), 'has an invalid print margin');
    }
    for (const brk of print.rowBreaks ?? []) bad(!Number.isInteger(brk) || brk < 1 || brk >= MAX_ROW, 'has an invalid row page break');
    for (const brk of print.colBreaks ?? []) bad(!Number.isInteger(brk) || brk < 1 || brk >= MAX_COL, 'has an invalid column page break');
    return { sheet, rows, hyperlinks, maxRow: rows.length, maxCol };
  });
}

function cellXml(
  cell: ExcelCellInput, row: number, col: number, styles: StyleBook, shared: SharedStrings, inline: boolean,
): string {
  if (cell === undefined || cell === null) return '';
  const ref = cellRef(row, col);
  const obj: ExcelCellObject = typeof cell === 'object' && !(cell instanceof Date) ? cell : { value: cell as ExcelScalar };
  const value = obj.value ?? null;
  const styleId = styles.xfId(obj.style, value instanceof Date);
  const sAttr = styleId ? ` s="${styleId}"` : '';
  if (obj.richText) {
    if (!obj.richText.length) invalid(`rich text cell ${ref} has no runs`);
    const runs = obj.richText.map(richRunXml).join('');
    if (inline) return `<c r="${ref}"${sAttr} t="inlineStr"><is>${runs}</is></c>`;
    return `<c r="${ref}"${sAttr} t="s"><v>${shared.add(`<si>${runs}</si>`)}</v></c>`;
  }
  if (value === null) return styleId ? `<c r="${ref}"${sAttr}/>` : '';
  if (typeof value === 'string') {
    checkText(value, `cell ${ref}`);
    if (inline) return `<c r="${ref}"${sAttr} t="inlineStr"><is><t${/^\s|\s$/.test(value) ? ' xml:space="preserve"' : ''}>${escText(value)}</t></is></c>`;
    return `<c r="${ref}"${sAttr} t="s"><v>${shared.add(plainTextXml(value))}</v></c>`;
  }
  if (typeof value === 'boolean') return `<c r="${ref}"${sAttr} t="b"><v>${value ? 1 : 0}</v></c>`;
  if (value instanceof Date) return `<c r="${ref}"${sAttr}><v>${dateToSerial(value)}</v></c>`;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid(`cell ${ref} holds a non-finite number`);
    return `<c r="${ref}"${sAttr}><v>${value}</v></c>`;
  }
  return invalid(`cell ${ref} holds a value the engine cannot write`);
}

function validationXml(v: ExcelValidation): string {
  const attrs = [`type="${v.type}"`, `allowBlank="${v.allowBlank === false ? 0 : 1}"`];
  if (v.type === 'list') {
    // showDropDown="1" hides the arrow in OOXML; the arrow shows when the attribute is 0 or absent.
    if (v.showDropDown === false) attrs.push('showDropDown="1"');
    if (!v.sourceRange) invalid(`list validation ${v.range} needs values or a source range`);
  } else {
    attrs.push(`operator="${v.operator ?? 'between'}"`);
    if (v.min === undefined) invalid(`validation ${v.range} needs a minimum`);
    if ((v.operator ?? 'between') === 'between' || v.operator === 'notBetween') {
      if (v.max === undefined) invalid(`validation ${v.range} needs a maximum`);
    }
  }
  if (v.promptTitle || v.prompt) attrs.push('showInputMessage="1"');
  if (v.errorTitle || v.error) attrs.push('showErrorMessage="1"', `errorStyle="${v.errorStyle ?? 'stop'}"`);
  if (v.promptTitle) attrs.push(`promptTitle="${esc(v.promptTitle)}"`);
  if (v.prompt) attrs.push(`prompt="${esc(v.prompt)}"`);
  if (v.errorTitle) attrs.push(`errorTitle="${esc(v.errorTitle)}"`);
  if (v.error) attrs.push(`error="${esc(v.error)}"`);
  const bound = (b: number | Date | undefined): string => (b instanceof Date ? String(dateToSerial(b)) : String(b));
  const formula1 = v.type === 'list' ? (v.sourceRange as string) : bound(v.min);
  const formula2 = v.type !== 'list' && v.max !== undefined ? `<formula2>${esc(bound(v.max))}</formula2>` : '';
  return `<dataValidation ${attrs.join(' ')} sqref="${esc(v.range)}"><formula1>${esc(formula1)}</formula1>${formula2}</dataValidation>`;
}

function sheetXml(p: PreparedSheet, styles: StyleBook, shared: SharedStrings, inline: boolean, protectDefault: boolean, password: string | undefined, workbookPasswordAttrs: string): string {
  const { sheet } = p;
  const tab = argb(sheet.tabColor);
  const print = sheet.print ?? {};
  let x = `${XML_DECL}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">`;
  x += '<sheetPr>';
  if (tab) x += `<tabColor rgb="${tab}"/>`;
  x += `<outlinePr summaryBelow="${sheet.outlineSummaryBelow === false ? 0 : 1}"/>`;
  if (print.fitToPage) x += '<pageSetUpPr fitToPage="1"/>';
  x += '</sheetPr>';
  x += `<dimension ref="${p.maxRow && p.maxCol ? `A1:${cellRef(p.maxRow, p.maxCol)}` : 'A1'}"/>`;
  const freeze = sheet.freeze;
  x += '<sheetViews><sheetView workbookViewId="0"';
  if (sheet.showGridLines === false) x += ' showGridLines="0"';
  if (sheet.rightToLeft) x += ' rightToLeft="1"';
  if (sheet.zoom) x += ` zoomScale="${Math.min(400, Math.max(10, Math.round(sheet.zoom)))}"`;
  x += '>';
  if (freeze && (freeze.x || freeze.y)) {
    const fx = freeze.x ?? 0;
    const fy = freeze.y ?? 0;
    const active = fx && fy ? 'bottomRight' : fx ? 'topRight' : 'bottomLeft';
    x += `<pane${fx ? ` xSplit="${fx}"` : ''}${fy ? ` ySplit="${fy}"` : ''} topLeftCell="${cellRef(fy + 1, fx + 1)}" activePane="${active}" state="frozen"/>`;
    x += `<selection pane="${active}" activeCell="${sheet.selection ?? cellRef(fy + 1, fx + 1)}" sqref="${sheet.selection ?? cellRef(fy + 1, fx + 1)}"/>`;
  } else if (sheet.selection) {
    x += `<selection activeCell="${sheet.selection}" sqref="${sheet.selection}"/>`;
  }
  x += '</sheetView></sheetViews>';
  x += `<sheetFormatPr defaultColWidth="${sheet.defaultColWidth ?? 8.43}" defaultRowHeight="${sheet.defaultRowHeight ?? 15}"${sheet.defaultColWidth ? ' customWidth="1"' : ''}/>`;
  if (sheet.columns?.length) {
    x += '<cols>';
    sheet.columns.forEach((col, i) => {
      const styleId = col.style ? styles.xfId(col.style) : 0;
      x += `<col min="${i + 1}" max="${i + 1}" width="${col.width ?? 8.43}" customWidth="1"` +
        `${col.hidden ? ' hidden="1"' : ''}${col.outlineLevel ? ` outlineLevel="${col.outlineLevel}"` : ''}` +
        `${col.bestFit ? ' bestFit="1"' : ''}${styleId ? ` style="${styleId}"` : ''}/>`;
    });
    x += '</cols>';
  }
  x += '<sheetData>';
  p.rows.forEach((row, ri) => {
    const styleId = row.style ? styles.xfId(row.style) : 0;
    const attrs = ` r="${ri + 1}"${row.height ? ` ht="${row.height}" customHeight="1"` : ''}` +
      `${row.hidden ? ' hidden="1"' : ''}${row.outlineLevel ? ` outlineLevel="${row.outlineLevel}"` : ''}` +
      `${styleId ? ` s="${styleId}" customFormat="1"` : ''}`;
    const cells = row.cells.map((cell, ci) => cellXml(cell, ri + 1, ci + 1, styles, shared, inline)).join('');
    x += cells || row.height || row.hidden ? `<row${attrs}>${cells}</row>` : '';
  });
  x += '</sheetData>';
  const protection = sheet.protection === false ? null : sheet.protection ?? (protectDefault ? {} : null);
  if (protection) {
    const merged = { password, ...protection };
    // The workbook password hash (100k SHA-512 spins) is computed once per workbook, not once per sheet.
    x += sheetProtectionXml(merged, merged.password !== undefined && merged.password === password ? workbookPasswordAttrs : undefined);
  }
  if (sheet.autoFilter) x += `<autoFilter ref="${esc(sheet.autoFilter)}"/>`;
  if (sheet.merges?.length) {
    x += `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${esc(m)}"/>`).join('')}</mergeCells>`;
  }
  let cfPriority = 0;
  for (const cf of sheet.conditionalFormats ?? []) {
    cfPriority++;
    x += `<conditionalFormatting sqref="${esc(cf.range)}"><cfRule type="cellIs" operator="${cf.operator}" priority="${cfPriority}" dxfId="${styles.dxfId(cf.style)}">` +
      `<formula>${cf.value}</formula>${cf.value2 !== undefined ? `<formula>${cf.value2}</formula>` : ''}</cfRule></conditionalFormatting>`;
  }
  if (sheet.validations?.length) {
    x += `<dataValidations count="${sheet.validations.length}">${sheet.validations.map(validationXml).join('')}</dataValidations>`;
  }
  if (p.hyperlinks.length) {
    let rel = 0;
    x += '<hyperlinks>';
    for (const link of p.hyperlinks) {
      if (link.target) {
        rel++;
        x += `<hyperlink ref="${link.ref}" r:id="rId${rel}"${link.tooltip ? ` tooltip="${esc(link.tooltip)}"` : ''}/>`;
      } else {
        x += `<hyperlink ref="${link.ref}" location="${esc(link.location as string)}"${link.tooltip ? ` tooltip="${esc(link.tooltip)}"` : ''}/>`;
      }
    }
    x += '</hyperlinks>';
  }
  if (print.horizontalCentered || print.verticalCentered || print.gridLines || print.headings) {
    x += `<printOptions${print.horizontalCentered ? ' horizontalCentered="1"' : ''}${print.verticalCentered ? ' verticalCentered="1"' : ''}` +
      `${print.gridLines ? ' gridLines="1"' : ''}${print.headings ? ' headings="1"' : ''}/>`;
  }
  const m = print.margins ?? {};
  x += `<pageMargins left="${m.left ?? 0.7}" right="${m.right ?? 0.7}" top="${m.top ?? 0.75}" bottom="${m.bottom ?? 0.75}" header="${m.header ?? 0.3}" footer="${m.footer ?? 0.3}"/>`;
  x += '<pageSetup';
  if (print.paperSize) x += ` paperSize="${print.paperSize}"`;
  if (print.orientation) x += ` orientation="${print.orientation}"`;
  if (print.fitToPage) x += ` fitToWidth="${print.fitToWidth ?? 1}" fitToHeight="${print.fitToHeight ?? 0}"`;
  else if (print.scale) x += ` scale="${print.scale}"`;
  x += '/>';
  if (print.header || print.footer || print.firstHeader || print.firstFooter || print.evenHeader || print.evenFooter) {
    x += `<headerFooter${print.differentFirst ? ' differentFirst="1"' : ''}${print.differentOddEven ? ' differentOddEven="1"' : ''}>` +
      (print.header ? `<oddHeader>${esc(print.header)}</oddHeader>` : '') +
      (print.footer ? `<oddFooter>${esc(print.footer)}</oddFooter>` : '') +
      (print.evenHeader ? `<evenHeader>${esc(print.evenHeader)}</evenHeader>` : '') +
      (print.evenFooter ? `<evenFooter>${esc(print.evenFooter)}</evenFooter>` : '') +
      (print.firstHeader ? `<firstHeader>${esc(print.firstHeader)}</firstHeader>` : '') +
      (print.firstFooter ? `<firstFooter>${esc(print.firstFooter)}</firstFooter>` : '') +
      '</headerFooter>';
  }
  if (print.rowBreaks?.length) {
    x += `<rowBreaks count="${print.rowBreaks.length}" manualBreakCount="${print.rowBreaks.length}">` +
      print.rowBreaks.map((r) => `<brk id="${r}" max="16383" man="1"/>`).join('') + '</rowBreaks>';
  }
  if (print.colBreaks?.length) {
    x += `<colBreaks count="${print.colBreaks.length}" manualBreakCount="${print.colBreaks.length}">` +
      print.colBreaks.map((c) => `<brk id="${c}" max="1048575" man="1"/>`).join('') + '</colBreaks>';
  }
  return `${x}</worksheet>`;
}

interface AssembleOptions {
  sheetNames: { name: string; state?: 'visible' | 'hidden' | 'veryHidden' }[];
  sheetParts: string[];
  sheetHyperlinks?: PreparedSheet['hyperlinks'][];
  stylesXml: string;
  sharedStringsXml: string | null;
  definedNames: string[];
  identity?: Record<string, string | number | boolean>;
  creator?: string; lastModifiedBy?: string; title?: string; subject?: string;
  keywords?: string; category?: string; description?: string; company?: string;
  created?: Date; modified?: Date;
  structureProtected: boolean; windowsProtected?: boolean; passwordAttrs?: string;
  activeSheet: number;
}

/** Assembles the .xlsx package from built sheet parts: the one packaging path of the buffered and
 *  the streaming writer, so both produce the same package shape. */
function assembleWorkbookPackage(opts: AssembleOptions): Buffer {
  const definedNames = opts.definedNames;
  const workbookXml = `${XML_DECL}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
    '<workbookPr/>' +
    (opts.structureProtected || opts.windowsProtected
      ? `<workbookProtection lockStructure="${opts.structureProtected ? 1 : 0}" lockWindows="${opts.windowsProtected ? 1 : 0}"${opts.passwordAttrs ?? ''}/>`
      : '') +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="16384" windowHeight="8192" activeTab="${opts.activeSheet}"/></bookViews>` +
    `<sheets>${opts.sheetNames.map((p, i) => `<sheet name="${esc(p.name)}" sheetId="${i + 1}"${p.state && p.state !== 'visible' ? ` state="${p.state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>` +
    (definedNames.length ? `<definedNames>${definedNames.join('')}</definedNames>` : '') +
    '<calcPr calcId="191029"/></workbook>';

  const workbookRels = `${XML_DECL}<Relationships xmlns="${PKG_REL_NS}">` +
    opts.sheetNames.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${opts.sheetNames.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/>` +
    (opts.sharedStringsXml === null ? '' : `<Relationship Id="rId${opts.sheetNames.length + 2}" Type="${REL_NS}/sharedStrings" Target="sharedStrings.xml"/>`) +
    '</Relationships>';

  for (const [what, text] of Object.entries({
    creator: opts.creator, lastModifiedBy: opts.lastModifiedBy, title: opts.title, subject: opts.subject,
    keywords: opts.keywords, category: opts.category, description: opts.description, company: opts.company,
  })) if (text !== undefined) checkText(text, what);
  const created = (opts.created ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const modified = (opts.modified ?? opts.created ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const coreXml = `${XML_DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    (opts.title ? `<dc:title>${esc(opts.title)}</dc:title>` : '') +
    (opts.subject ? `<dc:subject>${esc(opts.subject)}</dc:subject>` : '') +
    `<dc:creator>${esc(opts.creator ?? 'Scope Center')}</dc:creator>` +
    (opts.keywords ? `<cp:keywords>${esc(opts.keywords)}</cp:keywords>` : '') +
    (opts.description ? `<dc:description>${esc(opts.description)}</dc:description>` : '') +
    `<cp:lastModifiedBy>${esc(opts.lastModifiedBy ?? opts.creator ?? 'Scope Center')}</cp:lastModifiedBy>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${modified}</dcterms:modified>` +
    (opts.category ? `<cp:category>${esc(opts.category)}</cp:category>` : '') +
    '</cp:coreProperties>';
  const appXml = `${XML_DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ` +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    `<Application>Scope Center</Application>${opts.company ? `<Company>${esc(opts.company)}</Company>` : ''}</Properties>`;
  const customEntries = Object.entries(opts.identity ?? {});
  const customXml = customEntries.length
    ? `${XML_DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" ` +
      'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
      customEntries.map(([k, v], i) => `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${i + 2}" name="${esc(k)}">` +
      (typeof v === 'number' ? `<vt:r8>${v}</vt:r8>` : typeof v === 'boolean' ? `<vt:bool>${v ? 1 : 0}</vt:bool>` : `<vt:lpwstr>${esc(String(v))}</vt:lpwstr>`) +
      '</property>').join('') + '</Properties>'
    : null;

  const contentTypes = `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    opts.sheetNames.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    (opts.sharedStringsXml === null ? '' : '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    (customXml ? '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>' : '') +
    '</Types>';
  const rootRels = `${XML_DECL}<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    `<Relationship Id="rId3" Type="${REL_NS}/extended-properties" Target="docProps/app.xml"/>` +
    (customXml ? `<Relationship Id="rId4" Type="${REL_NS}/custom-properties" Target="docProps/custom.xml"/>` : '') +
    '</Relationships>';

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'docProps/core.xml': strToU8(coreXml),
    'docProps/app.xml': strToU8(appXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
    'xl/styles.xml': strToU8(opts.stylesXml),
  };
  if (customXml) files['docProps/custom.xml'] = strToU8(customXml);
  if (opts.sharedStringsXml !== null) files['xl/sharedStrings.xml'] = strToU8(opts.sharedStringsXml);
  opts.sheetNames.forEach((_, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(opts.sheetParts[i] as string);
    const external = (opts.sheetHyperlinks?.[i] ?? []).filter((l) => l.target);
    if (external.length) {
      files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = strToU8(
        `${XML_DECL}<Relationships xmlns="${PKG_REL_NS}">` +
        external.map((l, j) => `<Relationship Id="rId${j + 1}" Type="${REL_NS}/hyperlink" Target="${esc(l.target as string)}" TargetMode="External"/>`).join('') +
        '</Relationships>',
      );
    }
  });
  return Buffer.from(zipSync(files, { level: 6, mtime: new Date(Date.UTC(1980, 0, 1)) }));
}

/** Writes a workbook. The result is deterministic for the same input and created/modified stamps. */
export function writeExcelWorkbook(input: ExcelWorkbookInput): Buffer {
  const prepared = prepareSheets(input);
  const styles = new StyleBook();
  const shared = new SharedStrings();
  const inline = input.stringMode === 'inline';
  const protectSheets = input.protection?.sheets ?? true;
  const password = input.protection?.password;
  // Sheets are built before styles.xml and sharedStrings.xml so every style and string they use is registered.
  const workbookPasswordAttrs = passwordAttrs(password);
  const sheetParts = prepared.map((p) => sheetXml(p, styles, shared, inline, protectSheets, password, workbookPasswordAttrs));

  const definedNames: string[] = [];
  prepared.forEach((p, i) => {
    const print = p.sheet.print ?? {};
    if (print.printArea) definedNames.push(`<definedName name="_xlnm.Print_Area" localSheetId="${i}">${quoteSheet(p.sheet.name)}!${esc(print.printArea)}</definedName>`);
    const titles = [print.printTitlesRows ? `${quoteSheet(p.sheet.name)}!$${print.printTitlesRows.replace(':', ':$')}` : '',
      print.printTitlesCols ? `${quoteSheet(p.sheet.name)}!$${print.printTitlesCols.replace(':', ':$')}` : ''].filter(Boolean).join(',');
    if (titles) definedNames.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(titles)}</definedName>`);
  });
  if (input.identity) {
    Object.keys(input.identity).forEach((key, i) => {
      checkText(key, 'identity key');
      if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(key)) {
        definedNames.push(`<definedName name="${esc(key)}" hidden="1">${quoteSheet(input.identitySheetName ?? '_identity')}!$B$${i + 1}</definedName>`);
      }
    });
  }

  const active = input.activeSheet ?? prepared.findIndex((p) => (p.sheet.state ?? 'visible') === 'visible');
  if (!Number.isInteger(active) || active < 0 || active >= prepared.length ||
    (prepared[active]?.sheet.state ?? 'visible') !== 'visible') {
    invalid(`active sheet ${input.activeSheet} is not a visible sheet of this workbook`);
  }
  return assembleWorkbookPackage({
    sheetNames: prepared.map((p) => ({ name: p.sheet.name, state: p.sheet.state })),
    sheetParts,
    sheetHyperlinks: prepared.map((p) => p.hyperlinks),
    stylesXml: styles.xml(),
    sharedStringsXml: inline ? null : shared.xml(),
    definedNames,
    identity: input.identity,
    creator: input.creator, lastModifiedBy: input.lastModifiedBy, title: input.title,
    subject: input.subject, keywords: input.keywords, category: input.category,
    description: input.description, company: input.company,
    created: input.created, modified: input.modified,
    structureProtected: input.protection?.structure ?? true,
    windowsProtected: input.protection?.windows,
    passwordAttrs: workbookPasswordAttrs,
    activeSheet: active,
  });
}

/* ------------------------------------------------------------------ reader */

export interface ExcelReadCell {
  /** The value: text, number, boolean, a Date for a date-formatted number, or null. */
  value: string | number | boolean | Date | null;
  /** Rich-text runs when the cell holds formatted text. */
  richText?: ExcelRichRun[];
  hyperlink?: string;
  numFmt?: string;
  locked?: boolean;
  /** The cell held a formula; reported with its cached value in the legacy Master comparison mode and
   *  when `reportFormulas` is set, refused otherwise. Never evaluated. */
  formula?: boolean;
  formulaText?: string;
  sharedFormula?: string;
  /** The full cell style, so a reopened workbook keeps its formatting when written again. */
  style?: ExcelStyle;
  /** The cell holds an error value such as #N/A. */
  error?: boolean;
}

export interface ExcelReadSheet {
  name: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  /** rows[rowNumber][columnLetter] */
  rows: Map<number, Map<string, ExcelReadCell>>;
  merges: string[];
  autoFilter?: string;
  rightToLeft: boolean;
  freeze?: { x: number; y: number };
  tabColor?: string;
  protected: boolean;
  validations: {
    range: string; type: string; formula1?: string; formula2?: string;
    allowBlank?: boolean; operator?: string; showErrorMessage?: boolean;
    errorStyle?: string; errorTitle?: string; error?: string; promptTitle?: string; prompt?: string;
  }[];
  print?: {
    orientation?: string; paperSize?: number; fitToWidth?: number; fitToHeight?: number;
    printTitlesRows?: string; printTitlesCols?: string;
  };
  columns?: ({ width?: number; hidden?: boolean; style?: ExcelStyle } | undefined)[];
  rowHeights?: Map<number, number>;
  headerFooter?: ExcelModelHeaderFooter;
  protectionOptions?: ExcelModelProtectOptions;
}

export interface ExcelReadWorkbook {
  sheets: ExcelReadSheet[];
  sheetNames: string[];
  properties: Record<string, string>;
  /** Identity entries from the very-hidden identity sheet and custom properties, when present. */
  identity: Record<string, string>;
  structureProtected: boolean;
}

export interface ExcelReadOptions {
  fileName?: string;
  /** Read only these sheets (all sheets are still listed). Default: every sheet. */
  sheets?: string[];
  maxRow?: number;
  maxCol?: number;
  maxCells?: number;
  /** Package limits for the guard that runs before parsing; defaults are the Excel security settings. */
  guardLimits?: GuardLimits;
  /**
   * Legacy Master comparison only: report formula cells with their cached value and tolerate the inert parts
   * a real Master carries (tables, drawings, media, calc chain). The default strict mode refuses both.
   */
  legacyMasterCompare?: boolean;
  /** Report formula cells with their cached value instead of refusing the workbook, so the caller can
   *  refuse them per cell with its own reason (the template importers). Never evaluated. */
  reportFormulas?: boolean;
}

const decodeXml = (s: string): string =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m, cdata: string | undefined, g: string | undefined) => {
    if (cdata !== undefined) return cdata;
    switch (g) {
      case 'lt': return '<';
      case 'gt': return '>';
      case 'amp': return '&';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = (g as string).startsWith('#x') ? Number.parseInt((g as string).slice(2), 16) : Number.parseInt((g as string).slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
    }
  });

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name.replace(':', '\\:')}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decodeXml((m[1] ?? m[2]) as string) : undefined;
};

function checkXml(xml: string, part: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new ExcelEngineError('invalid_xml', `${part} declares a document type, which is refused`);
  }
  // An entity the engine does not know is refused, never expanded and never left as literal text in a value:
  // a real ampersand in a cell is written &amp; by every spreadsheet program, so a bare or named entity is crafted.
  const noCdata = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  for (const m of noCdata.matchAll(/&([A-Za-z][\w.-]*);/g)) {
    if (!['lt', 'gt', 'amp', 'quot', 'apos'].includes(m[1] as string)) {
      throw new ExcelEngineError('unknown_element', `${part} holds an entity the engine does not know: &${m[1]};`);
    }
  }
  if (/&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(noCdata)) {
    throw new ExcelEngineError('invalid_xml', `${part} holds a bare ampersand, which is not valid XML`);
  }
  for (const m of noCdata.matchAll(/&#(x[0-9a-fA-F]+|\d+);/g)) {
    const code = (m[1] as string).startsWith('x') ? Number.parseInt((m[1] as string).slice(1), 16) : Number.parseInt(m[1] as string, 10);
    if (code < 0x20 && ![0x9, 0xa, 0xd].includes(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0xfffe || code === 0xffff) {
      throw new ExcelEngineError('invalid_xml', `${part} holds a character reference a spreadsheet cell cannot hold`);
    }
  }
}

function richRuns(xml: string): ExcelRichRun[] {
  const noPh = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  const runs: ExcelRichRun[] = [];
  for (const m of noPh.matchAll(/<r>([\s\S]*?)<\/r>/g)) {
    const inner = m[1] as string;
    const text = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)]
      .map((t) => decodeXml(t[1] ?? '')).join('');
    const rPr = /<rPr>([\s\S]*?)<\/rPr>/.exec(inner)?.[1] ?? '';
    const font: ExcelFont = {};
    if (/<b(?:\s[^>]*)?\/>/.test(rPr) && !/<b[^>]*val="(?:0|false)"/.test(rPr)) font.bold = true;
    if (/<i(?:\s[^>]*)?\/>/.test(rPr) && !/<i[^>]*val="(?:0|false)"/.test(rPr)) font.italic = true;
    if (/<strike(?:\s[^>]*)?\/>/.test(rPr)) font.strike = true;
    if (/<u(?:\s[^>]*)?\/>/.test(rPr)) font.underline = true;
    const size = /<sz[^>]*val="([\d.]+)"/.exec(rPr)?.[1];
    if (size) font.size = Number(size);
    const color = /<color[^>]*rgb="([0-9A-Fa-f]{8})"/.exec(rPr)?.[1];
    if (color) font.color = color;
    const name = /<rFont[^>]*val="([^"]*)"/.exec(rPr)?.[1];
    if (name) font.name = decodeXml(name);
    runs.push(Object.keys(font).length ? { text, font } : { text });
  }
  if (!runs.length) {
    const text = [...noPh.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)]
      .map((t) => decodeXml(t[1] ?? '')).join('');
    if (text) runs.push({ text });
  }
  return runs;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const BUILTIN_FORMAT_CODES = new Map([...BUILTIN_NUM_FMTS].map(([code, id]) => [id, code]));

function isDateFormat(code: string): boolean {
  // Strip quoted literals, bracketed sections and backslash escapes in the
  // same order the old regular expressions did, but with plain scans: the
  // regexes were flagged for super-linear backtracking (Sonar S8786).
  const stripDelimited = (text: string, open: string, close: string): string => {
    let out = '';
    let i = 0;
    while (i < text.length) {
      if (text[i] !== open) { out += text[i]; i += 1; continue; }
      const end = text.indexOf(close, i + 1);
      if (end < 0) { out += text.slice(i); break; }
      i = end + 1;
    }
    return out;
  };
  const stripEscaped = (text: string): string => {
    let out = '';
    let i = 0;
    while (i < text.length) {
      const next = text[i + 1];
      if (text[i] === '\\' && next !== undefined && !'\n\r\u2028\u2029'.includes(next)) { i += 2; continue; }
      out += text[i];
      i += 1;
    }
    return out;
  };
  const s = stripEscaped(stripDelimited(stripDelimited(code, '"', '"'), '[', ']')).toLowerCase();
  if (/^[#0.,% e+-]*$/.test(s)) return false;
  return /[dy]/.test(s) || /(^|[^a-z])m{1,4}([^a-z]|$)/.test(s) && /[-/:]/.test(s);
}

interface StyleInfo {
  numFmt?: string;
  isDate: boolean;
  locked?: boolean;
  style?: ExcelStyle;
}

function readStyles(xml: string | undefined): StyleInfo[] {
  if (!xml) return [];
  checkXml(xml, 'xl/styles.xml');
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attr(m[0], 'numFmtId'));
    const code = attr(m[0], 'formatCode');
    if (Number.isFinite(id) && code) custom.set(id, code);
  }
  const section = (tag: string): string =>
    new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? '';
  const fonts: ExcelFont[] = [...section('fonts').matchAll(/<font>([\s\S]*?)<\/font>/g)].map((m) => {
    const inner = m[1] as string;
    const font: ExcelFont = {};
    const name = /<name[^>]*val="([^"]*)"/.exec(inner)?.[1];
    if (name) font.name = decodeXml(name);
    if (/<b(?:\s[^>]*)?\/>/.test(inner) && !/<b[^>]*val="(?:0|false)"/.test(inner)) font.bold = true;
    if (/<i(?:\s[^>]*)?\/>/.test(inner) && !/<i[^>]*val="(?:0|false)"/.test(inner)) font.italic = true;
    if (/<strike(?:\s[^>]*)?\/>/.test(inner)) font.strike = true;
    const underline = /<u(?:\s[^>]*val="([^"]*)")?\s*\/>/.exec(inner);
    if (underline) font.underline = (underline[1] as ExcelFont['underline']) ?? true;
    const size = /<sz[^>]*val="([\d.]+)"/.exec(inner)?.[1];
    if (size) font.size = Number(size);
    const color = /<color[^>]*rgb="([0-9A-Fa-f]{8})"/.exec(inner)?.[1];
    if (color) font.color = color;
    const vert = /<vertAlign[^>]*val="([^"]*)"/.exec(inner)?.[1];
    if (vert === 'superscript' || vert === 'subscript') font.vertAlign = vert;
    return font;
  });
  const fills: (ExcelFill | undefined)[] = [...section('fills').matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((m) => {
    const inner = m[1] as string;
    const pattern = /<patternFill[^>]*patternType="([^"]*)"/.exec(inner)?.[1] as ExcelFill['pattern'] | undefined;
    if (!pattern || pattern === 'none' || pattern === 'gray125') return undefined;
    const fg = /<fgColor[^>]*rgb="([0-9A-Fa-f]{8})"/.exec(inner)?.[1];
    const bg = /<bgColor[^>]*rgb="([0-9A-Fa-f]{8})"/.exec(inner)?.[1];
    return { pattern, fgColor: fg, bgColor: bg };
  });
  const borders: (ExcelBorder | undefined)[] = [...section('borders').matchAll(/<border\b([^>]*)>([\s\S]*?)<\/border>/g)].map((m) => {
    const inner = m[2] as string;
    const side = (tag: string): ExcelBorderSide | undefined => {
      const sm = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`).exec(inner);
      const style = sm ? attr(sm[1] as string, 'style') : undefined;
      if (!style) return undefined;
      const color = /<color[^>]*rgb="([0-9A-Fa-f]{8})"/.exec(sm?.[2] ?? '')?.[1];
      return { style: style as ExcelBorderSide['style'], ...(color ? { color } : {}) };
    };
    const border: ExcelBorder = {
      top: side('top'), left: side('left'), bottom: side('bottom'), right: side('right'), diagonal: side('diagonal'),
      diagonalUp: /diagonalUp="(?:1|true)"/.test(m[1] as string) || undefined,
      diagonalDown: /diagonalDown="(?:1|true)"/.test(m[1] as string) || undefined,
    };
    return Object.values(border).some((v) => v !== undefined) ? border : undefined;
  });
  const xfs = section('cellXfs');
  const out: StyleInfo[] = [];
  for (const m of xfs.matchAll(/<xf\b([^>]*?)(?:\/>|>([\s\S]*?)<\/xf>)/g)) {
    const attrs = m[1] as string;
    const inner = m[2] ?? '';
    const id = Number(attr(attrs, 'numFmtId') ?? '0');
    const code = custom.get(id) ?? BUILTIN_FORMAT_CODES.get(id);
    const protection = /<protection\b([^>]*)\/>/.exec(inner)?.[1];
    const style: ExcelStyle = {};
    const font = fonts[Number(attr(attrs, 'fontId') ?? '0')];
    if (font && Object.keys(font).length) style.font = font;
    const fill = fills[Number(attr(attrs, 'fillId') ?? '0')];
    if (fill) style.fill = fill;
    const border = borders[Number(attr(attrs, 'borderId') ?? '0')];
    if (border) style.border = border;
    const alignmentTag = /<alignment\b([^>]*)\/>/.exec(inner)?.[1];
    if (alignmentTag) {
      const alignment: ExcelAlignment = {};
      const horizontal = attr(alignmentTag, 'horizontal');
      if (horizontal) alignment.horizontal = horizontal as ExcelAlignment['horizontal'];
      const vertical = attr(alignmentTag, 'vertical');
      if (vertical) alignment.vertical = vertical as ExcelAlignment['vertical'];
      if (/wrapText="(?:1|true)"/.test(alignmentTag)) alignment.wrapText = true;
      if (/shrinkToFit="(?:1|true)"/.test(alignmentTag)) alignment.shrinkToFit = true;
      const indent = Number(attr(alignmentTag, 'indent') ?? '');
      if (indent) alignment.indent = indent;
      const rotation = Number(attr(alignmentTag, 'textRotation') ?? '');
      if (rotation) alignment.textRotation = rotation;
      const readingOrder = Number(attr(alignmentTag, 'readingOrder') ?? '');
      if (readingOrder === 1 || readingOrder === 2) alignment.readingOrder = readingOrder;
      if (Object.keys(alignment).length) style.alignment = alignment;
    }
    if (code && code !== 'General') style.numFmt = code;
    const locked = protection === undefined ? undefined : !/locked="(?:0|false)"/.test(protection);
    if (locked !== undefined) style.locked = locked;
    if (protection !== undefined && /hidden="(?:1|true)"/.test(protection)) style.hidden = true;
    out.push({
      numFmt: code,
      isDate: BUILTIN_DATE_FORMATS.has(id) || (code !== undefined && isDateFormat(code)),
      locked,
      style: Object.keys(style).length ? style : undefined,
    });
  }
  return out;
}

const STRICT_PARTS = [
  /^\[Content_Types\]\.xml$/, /^_rels\/\.rels$/, /^docProps\/(core|app|custom)\.xml$/,
  /^xl\/workbook\.xml$/, /^xl\/_rels\/workbook\.xml\.rels$/, /^xl\/worksheets\/sheet\d+\.xml$/,
  /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/, /^xl\/sharedStrings\.xml$/, /^xl\/styles\.xml$/,
  /^xl\/theme\/theme\d+\.xml$/,
  // Known inert parts a spreadsheet program adds on save; they carry no cell content and run nothing.
  /^xl\/calcChain\.xml$/,
];
const LEGACY_EXTRA_PARTS = [
  /^xl\/tables\/table\d+\.xml$/, /^xl\/drawings\/drawing\d+\.xml$/, /^xl\/drawings\/_rels\/drawing\d+\.xml\.rels$/,
  /^xl\/media\/image\d+\.(png|jpe?g|gif|bmp)$/i, /^xl\/charts\/chart\d+\.xml$/, /^xl\/charts\/_rels\/chart\d+\.xml\.rels$/,
  /^xl\/comments\d+\.xml$/, /^xl\/persons\/person\.xml$/,
  /^xl\/threadedComments\/threadedComment\d+\.xml$/,
];

const KNOWN_SHEET_ELEMENTS = new Set([
  'worksheet', 'sheetPr', 'tabColor', 'outlinePr', 'pageSetUpPr', 'dimension', 'sheetViews', 'sheetView',
  'pane', 'selection', 'pivotSelection', 'sheetFormatPr', 'cols', 'col', 'sheetData', 'row', 'c', 'v', 'f',
  'is', 't', 'r', 'rPr', 'rFont', 'charset', 'family', 'b', 'i', 'strike', 'color', 'sz', 'u', 'vertAlign', 'rPh', 'scheme', 'condense', 'extend', 'outline', 'shadow',
  'sheetCalcPr', 'sheetProtection', 'autoFilter', 'filterColumn', 'filters', 'filter', 'customFilters',
  'customFilter', 'sortState', 'sortCondition', 'mergeCells', 'mergeCell', 'phoneticPr', 'conditionalFormatting',
  'cfRule', 'formula', 'dataValidations', 'dataValidation', 'formula1', 'formula2', 'hyperlinks', 'hyperlink',
  'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'oddHeader', 'oddFooter', 'evenHeader', 'evenFooter',
  'firstHeader', 'firstFooter', 'rowBreaks', 'colBreaks', 'brk', 'dataConsolidate', 'customSheetViews',
  'customSheetView', 'protectedRanges', 'protectedRange', 'scenarios', 'scenario', 'inputCells',
]);
const LEGACY_SHEET_ELEMENTS = new Set(['drawing', 'legacyDrawing', 'tableParts', 'tablePart', 'extLst', 'ext', 'controls', 'control', 'oleObjects', 'oleObject']);

/**
 * The one extension a spreadsheet program adds to a template sheet on save that must keep reading: the
 * compatibility copy of data validations (and conditional formats) whose list lives on another sheet, written
 * as x14: elements inside extLst. It carries no cell value; its formulas are checked like plain validations
 * (no external reference, no function call) and the plain elements beside it are what the reader reports.
 * Any other extension content is unknown and refused.
 */
const KNOWN_EXT_ELEMENTS = new Set([
  'dataValidations', 'dataValidation', 'formula1', 'formula2', 'f', 'sqref',
  'conditionalFormattings', 'conditionalFormatting', 'cfRule', 'cfvo', 'color', 'colorScale',
  'dataBar', 'iconSet', 'icon', 'cfIcon', 'extLst', 'ext',
]);

/** A validation or defined-name formula may name a range or a literal; it may never reach outside or call a function. */
function checkValidationFormula(formula: string, where: string): void {
  const noLiterals = formula.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
  if (noLiterals.includes('[') || noLiterals.includes('(') || /#REF!/i.test(noLiterals)) {
    throw new ExcelEngineError('external_link', `${where} holds a formula that reaches outside the workbook or calls a function: ${formula.slice(0, 80)}`);
  }
}

/** A range the reader reports (merge, filter, validation) must be a real range inside the grid. */
function checkRangeToken(token: string, sheetName: string): { from: { row: number; col: number }; to: { row: number; col: number } } {
  const cell = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;
  const parts = token.split(':');
  const parse = (part: string): { row: number; col: number } => {
    const m = cell.exec(part);
    if (m) {
      const col = colIndex(m[1] as string);
      const row = Number(m[2]);
      if (col > MAX_COL || row < 1 || row > MAX_ROW) throw new ExcelEngineError('invalid_xml', `sheet "${sheetName}" holds a range outside the spreadsheet grid: ${token}`);
      return { row, col };
    }
    const colOnly = /^\$?([A-Za-z]{1,3})$/.exec(part);
    if (colOnly && colIndex(colOnly[1] as string) <= MAX_COL) return { row: 1, col: colIndex(colOnly[1] as string) };
    const rowOnly = /^\$?(\d+)$/.exec(part);
    if (rowOnly && Number(rowOnly[1]) >= 1 && Number(rowOnly[1]) <= MAX_ROW) return { row: Number(rowOnly[1]), col: 1 };
    throw new ExcelEngineError('invalid_xml', `sheet "${sheetName}" holds a range the engine cannot read: ${token}`);
  };
  if (parts.length === 1) {
    const at = parse(parts[0] as string);
    return { from: at, to: at };
  }
  if (parts.length !== 2) throw new ExcelEngineError('invalid_xml', `sheet "${sheetName}" holds a range the engine cannot read: ${token}`);
  const a = parse(parts[0] as string);
  const b = parse(parts[1] as string);
  return { from: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) }, to: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) } };
}

function checkExtensionFormulas(xml: string, sheetName: string): void {
  for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?(?:f|formula1|formula2)(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?(?:f|formula1|formula2)>/g)) {
    checkValidationFormula(decodeXml(m[1] as string), `sheet "${sheetName}"`);
  }
}

function checkSheetElements(xml: string, sheetName: string, legacy: boolean): void {
  if (legacy) {
    for (const m of xml.matchAll(/<([A-Za-z_][\w.-]*)(?=[\s/>])/g)) {
      const name = m[1] as string;
      if (KNOWN_SHEET_ELEMENTS.has(name) || LEGACY_SHEET_ELEMENTS.has(name)) continue;
      throw new ExcelEngineError('unknown_element', `sheet "${sheetName}" holds an element the engine does not know: <${name}>`);
    }
    return;
  }
  // Extension regions are validated on their own terms, then removed so their prefixed elements are not
  // mistaken for sheet content; a prefixed element anywhere else would be silently unread, so it is refused.
  let rest = xml;
  for (const m of xml.matchAll(/<extLst(?:\s[^>]*)?>[\s\S]*?<\/extLst>/g)) {
    const region = m[0];
    for (const e of region.matchAll(/<([A-Za-z_][\w.-]*)(?::([A-Za-z_][\w.-]*))?(?=[\s/>])/g)) {
      const local = (e[2] ?? e[1]) as string;
      if (local === 'extLst' || local === 'ext') continue;
      if (!e[2] || !KNOWN_EXT_ELEMENTS.has(local)) {
        throw new ExcelEngineError('unknown_element', `sheet "${sheetName}" holds an extension element the engine does not know: <${e[2] ? `${e[1]}:` : ''}${local}>`);
      }
    }
    checkExtensionFormulas(region, sheetName);
    rest = rest.replace(region, '');
  }
  const prefixed = /<([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)(?=[\s/>])/.exec(rest);
  if (prefixed) {
    throw new ExcelEngineError('unknown_element', `sheet "${sheetName}" holds a prefixed element the engine does not know: <${prefixed[1]}:${prefixed[2]}>`);
  }
  for (const m of rest.matchAll(/<([A-Za-z_][\w.-]*)(?=[\s/>])/g)) {
    const name = m[1] as string;
    if (KNOWN_SHEET_ELEMENTS.has(name)) continue;
    throw new ExcelEngineError('unknown_element', `sheet "${sheetName}" holds an element the engine does not know: <${name}>`);
  }
}

/** Elements the engine knows in each non-sheet XML part; anything else in strict mode is unknown and refused. */
const KNOWN_PART_ELEMENTS: Record<string, Set<string>> = {
  'xl/workbook.xml': new Set([
    'workbook', 'fileVersion', 'fileSharing', 'workbookPr', 'workbookProtection', 'bookViews', 'workbookView',
    'customWorkbookViews', 'customWorkbookView', 'sheets', 'sheet', 'definedNames', 'definedName', 'calcPr',
    'oleSize', 'smartTagPr', 'smartTagTypes', 'smartTagType', 'webPublishing', 'fileRecoveryPr',
    'functionGroups', 'functionGroup', 'revisionPtr', 'absPath', 'extLst', 'ext',
  ]),
  'xl/styles.xml': new Set([
    'styleSheet', 'numFmts', 'numFmt', 'fonts', 'font', 'name', 'charset', 'family', 'b', 'i', 'strike', 'color',
    'sz', 'u', 'vertAlign', 'scheme', 'condense', 'extend', 'outline', 'shadow', 'fills', 'fill', 'patternFill',
    'fgColor', 'bgColor', 'gradientFill', 'stop', 'borders', 'border', 'left', 'right', 'top', 'bottom', 'diagonal',
    'vertical', 'horizontal', 'cellStyleXfs', 'cellXfs', 'xf', 'alignment', 'protection', 'cellStyles', 'cellStyle',
    'dxfs', 'dxf', 'tableStyles', 'tableStyle', 'tableStyleElement', 'colors', 'indexedColors', 'rgbColor', 'mruColors',
    'extLst', 'ext',
  ]),
  'xl/sharedStrings.xml': new Set([
    'sst', 'si', 't', 'r', 'rPr', 'rFont', 'charset', 'family', 'b', 'i', 'strike', 'color', 'sz', 'u', 'vertAlign',
    'scheme', 'condense', 'extend', 'outline', 'shadow', 'rPh', 'phoneticPr',
  ]),
};
/** Prefixed elements a spreadsheet program writes into the workbook part that carry no cell content. */
const KNOWN_WORKBOOK_PREFIXED = new Set(['AlternateContent', 'Choice', 'Fallback', 'absPath', 'workbookPr', 'revisionPtr']);
/** Prefixed style elements the previous template library writes into every workbook; formatting only, no values. */
const KNOWN_STYLES_PREFIXED = new Set(['slicerStyles', 'timelineStyles']);

function checkPartElements(xml: string, partName: string): void {
  const known = KNOWN_PART_ELEMENTS[partName];
  if (!known) return;
  for (const m of xml.matchAll(/<([A-Za-z_][\w.-]*)(?::([A-Za-z_][\w.-]*))?(?=[\s/>])/g)) {
    if (m[2]) {
      if (partName === 'xl/workbook.xml' && KNOWN_WORKBOOK_PREFIXED.has(m[2])) continue;
      if (partName === 'xl/styles.xml' && KNOWN_STYLES_PREFIXED.has(m[2])) continue;
      throw new ExcelEngineError('unknown_element', `${partName} holds a prefixed element the engine does not know: <${m[1]}:${m[2]}>`);
    }
    if (!known.has(m[1] as string)) {
      throw new ExcelEngineError('unknown_element', `${partName} holds an element the engine does not know: <${m[1]}>`);
    }
  }
}

/** Error values a spreadsheet cell may hold; anything else in an error cell is crafted. */
const KNOWN_ERROR_VALUES = new Set([
  '#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA',
  '#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#UNKNOWN!', '#CONNECT!', '#BUSY!',
]);

/** Content types a values-only workbook may declare; a type the engine does not know is refused, never ignored. */
const KNOWN_CONTENT_TYPES = new Set([
  'application/vnd.openxmlformats-package.relationships+xml',
  'application/xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml',
  'application/vnd.openxmlformats-officedocument.theme+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings',
  'application/vnd.openxmlformats-package.core-properties+xml',
  'application/vnd.openxmlformats-officedocument.extended-properties+xml',
  'application/vnd.openxmlformats-officedocument.custom-properties+xml',
  'image/jpeg', 'image/png', 'image/x-wmf',
  // The previous template library declares this default in every workbook it writes, with no such part;
  // the declaration is inert and an actual VML part is still refused as an unknown part above.
  'application/vnd.openxmlformats-officedocument.vmlDrawing',
]);

function checkContentTypes(xml: string): void {
  for (const m of xml.matchAll(/<(?:Default|Override)\b[^>]*>/g)) {
    const type = attr(m[0], 'ContentType');
    if (!type || !KNOWN_CONTENT_TYPES.has(type)) {
      throw new ExcelEngineError('unknown_part', `the workbook declares a content type the engine does not know: ${type ?? '(none)'}`);
    }
  }
}

/**
 * Reads a workbook as values only. The package guard runs first (macros, embedded objects, external links and
 * zip bombs are refused there); then every part and sheet element must be one the engine knows, and a formula
 * cell is refused rather than evaluated.
 */
export function readExcelWorkbook(buf: Buffer, options: ExcelReadOptions = {}): ExcelReadWorkbook {
  const fileName = options.fileName ?? 'workbook.xlsx';
  let source = buf;
  const guard = guardXlsx(fileName, source, options.guardLimits);
  if (!guard.ok) {
    throw new ExcelEngineError(
      guard.reason === 'macros_not_allowed' ? 'macros_not_allowed' : guard.reason === 'size_or_rows_exceeded' ? 'size_or_rows_exceeded' : 'not_xlsx',
      guard.detail ?? 'The file is not accepted as an .xlsx workbook.',
    );
  }
  const repacked = normalizeSpreadsheetPrefixes(source);
  if (repacked) {
    const again = guardXlsx(fileName, repacked, options.guardLimits);
    if (!again.ok) throw new ExcelEngineError('not_xlsx', again.detail ?? 'The file is not accepted as an .xlsx workbook.');
    source = repacked;
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(source));
  } catch {
    throw new ExcelEngineError('not_xlsx', 'The file is not a zip package.');
  }
  const legacy = options.legacyMasterCompare === true;
  const reportFormulas = legacy || options.reportFormulas === true;
  for (const name of Object.keys(files)) {
    if (name.endsWith('/')) continue; // zip directory entries carry nothing
    if (!isAllowedXlsxPart(name)) {
      throw new ExcelEngineError('unknown_part', `the workbook holds a part that is not allowed in an uploaded spreadsheet: ${name}`);
    }
    if (STRICT_PARTS.some((re) => re.test(name))) continue;
    if (legacy && LEGACY_EXTRA_PARTS.some((re) => re.test(name))) continue;
    throw new ExcelEngineError('unknown_part', `the workbook holds a part the engine does not know: ${name}`);
  }
  const part = (name: string): string | undefined => {
    const data = files[name];
    if (!data) return undefined;
    const xml = strFromU8(data);
    checkXml(xml, name);
    return xml;
  };
  const workbookXml = part('xl/workbook.xml');
  const workbookRels = part('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !workbookRels) throw new ExcelEngineError('not_xlsx', 'The workbook has no workbook part.');
  const contentTypes = part('[Content_Types].xml') ?? '';
  if (/macroEnabled|vbaProject/i.test(contentTypes)) {
    throw new ExcelEngineError('macros_not_allowed', 'This is a macro-enabled workbook. Save it as a plain .xlsx.');
  }
  if (!legacy) {
    checkContentTypes(contentTypes);
    checkPartElements(workbookXml, 'xl/workbook.xml');
    for (const m of workbookXml.matchAll(/<definedName\b[^>]*>([\s\S]*?)<\/definedName>/g)) {
      checkValidationFormula(decodeXml(m[1] as string), 'the workbook defined names');
    }
  }
  const date1904 = /<workbookPr[^>]*date1904="(?:1|true)"/.test(workbookXml);
  const structureProtected = /<workbookProtection[^>]*lockStructure="(?:1|true)"/.test(workbookXml);

  const relTarget = new Map<string, string>();
  const relType = new Map<string, string>();
  for (const m of workbookRels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    const mode = attr(m[0], 'TargetMode');
    const type = attr(m[0], 'Type') ?? '';
    if (mode === 'External') throw new ExcelEngineError('external_link', 'the workbook links to an external part');
    if (!id || !target) throw new ExcelEngineError('invalid_xml', 'a workbook relationship has no id or target');
    if (relTarget.has(id)) throw new ExcelEngineError('invalid_xml', `the workbook holds two relationships named ${id}`);
    if (!legacy && !/\/(worksheet|styles|sharedStrings|theme|calcChain)$/.test(type)) {
      throw new ExcelEngineError('unknown_part', `the workbook links to a part the engine does not know: ${type}`);
    }
    relType.set(id, type);
    const resolved = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    if (resolved.includes('..')) throw new ExcelEngineError('external_link', 'the workbook links outside its package');
    relTarget.set(id, resolved);
  }

  const sharedXml = part('xl/sharedStrings.xml');
  if (sharedXml && !legacy) checkPartElements(sharedXml, 'xl/sharedStrings.xml');
  const shared: ExcelRichRun[][] = sharedXml
    ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => richRuns(m[1] ?? ''))
    : [];
  if (sharedXml) {
    const declared = attr(/<sst\b[^>]*>/.exec(sharedXml)?.[0] ?? '', 'uniqueCount');
    if (declared !== undefined && Number(declared) !== shared.length) {
      throw new ExcelEngineError('invalid_xml', 'the shared strings declare a count that does not match their content');
    }
  }
  const stylesXml = part('xl/styles.xml');
  if (stylesXml && !legacy) checkPartElements(stylesXml, 'xl/styles.xml');
  const styles = readStyles(stylesXml);

  const sheetDefs: { name: string; state: ExcelReadSheet['state']; path: string }[] = [];
  const seenNames = new Set<string>();
  const seenPaths = new Set<string>();
  for (const m of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name');
    const rid = attr(m[0], 'r:id');
    const state = attr(m[0], 'state');
    if (!name || !rid) throw new ExcelEngineError('not_xlsx', 'a sheet has no name or target');
    if (state !== undefined && state !== 'visible' && state !== 'hidden' && state !== 'veryHidden') {
      throw new ExcelEngineError('unknown_element', `sheet "${name}" holds a state the engine does not know: ${state}`);
    }
    if (seenNames.has(name.toLowerCase())) throw new ExcelEngineError('not_xlsx', `duplicate sheet name "${name}"`);
    seenNames.add(name.toLowerCase());
    const path = relTarget.get(rid);
    if (!path || !files[path]) throw new ExcelEngineError('not_xlsx', `sheet "${name}" points at a missing part`);
    if (seenPaths.has(path)) throw new ExcelEngineError('not_xlsx', `two sheets point at the same part ${path}`);
    seenPaths.add(path);
    if (!legacy && !(relType.get(rid) ?? '').endsWith('/worksheet')) {
      throw new ExcelEngineError('unknown_part', `sheet "${name}" is not a worksheet part`);
    }
    sheetDefs.push({ name, state: state === 'hidden' || state === 'veryHidden' ? state : 'visible', path });
  }
  if (!sheetDefs.length) throw new ExcelEngineError('not_xlsx', 'The workbook has no sheet.');

  const wanted = options.sheets ? new Set(options.sheets) : null;
  const maxRow = options.maxRow ?? MAX_ROW;
  const maxCol = options.maxCol ?? MAX_COL;
  let cellBudget = options.maxCells ?? 2000000;

  const sheets: ExcelReadSheet[] = [];
  for (const def of sheetDefs) {
    if (wanted && !wanted.has(def.name)) continue;
    const xml = part(def.path) as string;
    checkSheetElements(xml, def.name, legacy);

    const relsPath = def.path.replace('xl/worksheets/', 'xl/worksheets/_rels/') + '.rels';
    const linkTargets = new Map<string, string>();
    const sheetRels = part(relsPath);
    if (sheetRels) {
      for (const m of sheetRels.matchAll(/<Relationship\b[^>]*>/g)) {
        const id = attr(m[0], 'Id');
        const target = attr(m[0], 'Target');
        const type = attr(m[0], 'Type') ?? '';
        if (!id || !target) continue;
        if (!type.endsWith('/hyperlink')) {
          if (!legacy) throw new ExcelEngineError('unknown_part', `sheet "${def.name}" links to a part the engine does not know`);
          continue;
        }
        if (!/^(https?|mailto|tel):/i.test(target)) {
          throw new ExcelEngineError('external_link', `sheet "${def.name}" holds a hyperlink that is not allowed`);
        }
        linkTargets.set(id, target);
      }
    }
    const hyperlinks = new Map<string, string>();
    for (const m of xml.matchAll(/<hyperlink\b[^>]*>/g)) {
      const ref = attr(m[0], 'ref');
      const rid = attr(m[0], 'r:id');
      const location = attr(m[0], 'location');
      if (!ref) continue;
      if (rid) {
        const target = linkTargets.get(rid);
        if (!target) throw new ExcelEngineError('external_link', `sheet "${def.name}" hyperlink ${ref} has no target`);
        hyperlinks.set(ref, target);
      } else if (location) {
        if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(location) || location.includes('\\') || location.startsWith('/')) {
          throw new ExcelEngineError('external_link', `sheet "${def.name}" hyperlink ${ref} points outside the workbook`);
        }
        hyperlinks.set(ref, `#${location}`);
      }
    }

    const rows = new Map<number, Map<string, ExcelReadCell>>();
    const seenRows = new Set<number>();
    for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
      const rn = Number(attr((rm[1] ?? rm[3]) as string, 'r'));
      if (!Number.isInteger(rn) || rn < 1 || rn > MAX_ROW) throw new ExcelEngineError('invalid_xml', `sheet "${def.name}" holds a row with no valid number`);
      if (seenRows.has(rn)) throw new ExcelEngineError('invalid_xml', `sheet "${def.name}" holds row ${rn} twice`);
      seenRows.add(rn);
      if (rn > maxRow) continue;
      const body = rm[2] ?? '';
      const cells = new Map<string, ExcelReadCell>();
      const seenCells = new Set<string>();
      for (const m of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        if (--cellBudget < 0) throw new ExcelEngineError('size_or_rows_exceeded', 'the workbook holds more cells than the limit');
        const a = m[1] as string;
        const ref = attr(a, 'r');
        if (!ref) throw new ExcelEngineError('invalid_xml', `sheet "${def.name}" holds a cell with no reference`);
        const letters = /^([A-Z]+)(\d+)$/.exec(ref);
        if (!letters || Number(letters[2]) !== rn) throw new ExcelEngineError('invalid_xml', `cell ${ref} sits in the wrong row`);
        if (colIndex(letters[1] as string) > MAX_COL) throw new ExcelEngineError('invalid_xml', `cell ${ref} sits outside the spreadsheet grid`);
        if (seenCells.has(letters[1] as string)) throw new ExcelEngineError('invalid_xml', `sheet "${def.name}" holds cell ${ref} twice`);
        seenCells.add(letters[1] as string);
        if (colIndex(letters[1] as string) > maxCol) continue;
        const inner = m[2] ?? '';
        const type = attr(a, 't');
        const styleIndex = attr(a, 's');
        if (styleIndex !== undefined && (!/^\d+$/.test(styleIndex) || styles[Number(styleIndex)] === undefined)) {
          throw new ExcelEngineError('invalid_xml', `cell ${ref} points at a style the workbook does not hold`);
        }
        const style = styles[Number(styleIndex ?? '0')];
        const hasFormula = /<f\b/.test(inner);
        if (hasFormula && !reportFormulas) {
          throw new ExcelEngineError('formula_not_allowed', `cell ${def.name}!${ref} holds a formula; cells must hold values only`);
        }
        const innerRest = inner.replace(/<f\b[^>]*(?:\/>|>[\s\S]*?<\/f>)/, '').trim();
        if (innerRest !== '' && !/^<v>[^<]*<\/v>$/.test(innerRest)
          && !(/^<is>[\s\S]*<\/is>$/.test(innerRest) && (innerRest.match(/<is>/g) ?? []).length === 1)) {
          throw new ExcelEngineError('invalid_xml', `cell ${ref} holds content the engine does not know`);
        }
        if (type === 'inlineStr' && innerRest !== '' && !innerRest.startsWith('<is>')) {
          throw new ExcelEngineError('invalid_xml', `cell ${ref} declares inline text but holds another value`);
        }
        if (type !== 'inlineStr' && innerRest.startsWith('<is>')) {
          throw new ExcelEngineError('invalid_xml', `cell ${ref} holds inline text without declaring it`);
        }
        const vRaw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let value: ExcelReadCell['value'] = null;
        let runs: ExcelRichRun[] | undefined;
        let error = false;
        if (type === 's') {
          if (vRaw === undefined || !/^\d+$/.test(vRaw)) throw new ExcelEngineError('invalid_xml', `cell ${ref} has no valid shared string index`);
          runs = shared[Number(vRaw)];
          if (!runs) throw new ExcelEngineError('invalid_xml', `cell ${ref} points at a missing shared string`);
          value = runs.map((r) => r.text).join('');
        } else if (type === 'inlineStr') {
          runs = richRuns(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? '');
          value = runs.map((r) => r.text).join('');
        } else if (type === 'str') {
          if (!hasFormula && !reportFormulas) throw new ExcelEngineError('unknown_element', `cell ${ref} holds a formula-result string with no formula`);
          value = vRaw !== undefined ? decodeXml(vRaw) : null;
        } else if (type === 'b') {
          if (vRaw !== '0' && vRaw !== '1' && vRaw !== 'true' && vRaw !== 'false') {
            throw new ExcelEngineError('invalid_xml', `cell ${ref} holds a boolean value the engine does not know`);
          }
          value = vRaw === '1' || vRaw === 'true';
        } else if (type === 'e') {
          error = true;
          value = vRaw !== undefined ? decodeXml(vRaw) : null;
          if (typeof value !== 'string' || !KNOWN_ERROR_VALUES.has(value)) {
            throw new ExcelEngineError('invalid_xml', `cell ${ref} holds an error value the engine does not know`);
          }
        } else if (type === 'd') {
          const d = vRaw !== undefined ? new Date(decodeXml(vRaw)) : null;
          if (!d || Number.isNaN(d.getTime())) throw new ExcelEngineError('invalid_xml', `cell ${ref} holds a date that cannot be read`);
          value = d;
        } else if (type === undefined || type === 'n') {
          if (vRaw !== undefined && vRaw !== '') {
            if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(vRaw)) {
              throw new ExcelEngineError('invalid_xml', `cell ${ref} holds a number that cannot be read`);
            }
            const n = Number(vRaw);
            if (!Number.isFinite(n)) throw new ExcelEngineError('invalid_xml', `cell ${ref} holds a number that cannot be read`);
            if (style?.isDate && (n < 0 || n > 2958466)) {
              throw new ExcelEngineError('invalid_xml', `cell ${ref} holds a date outside the spreadsheet date range`);
            }
            value = style?.isDate && n > 0 ? serialToDate(n, date1904) : n;
          }
        } else {
          throw new ExcelEngineError('unknown_element', `cell ${ref} holds a value type the engine does not know: ${type}`);
        }
        if (typeof value === 'string') {
          if (value.length > MAX_CELL_TEXT) {
            throw new ExcelEngineError('size_or_rows_exceeded', `cell ${ref} holds more than ${MAX_CELL_TEXT} characters`);
          }
          // eslint-disable-next-line no-control-regex -- control characters are the point of this check
          if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
            if (!legacy) throw new ExcelEngineError('invalid_xml', `cell ${ref} holds characters a spreadsheet cell cannot hold`);
            // eslint-disable-next-line no-control-regex -- control characters are the point of this check
            value = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
          }
          // An exact empty string is a written value (the _tpl identity carries empty fields);
          // only a whitespace-only cell reads as blank.
          if (!hasFormula && value !== '' && value.trim() === '') value = null;
        }
        // A styled-but-empty cell (an unlocked template cell) is kept: it carries the row count and
        // the lock state a reopened template must preserve.
        if (value === null && !hasFormula && !hyperlinks.has(ref) && !style?.style) continue;
        const cell: ExcelReadCell = { value };
        if (runs && runs.some((r) => r.font)) cell.richText = runs;
        if (hasFormula) {
          cell.formula = true;
          const fTag = /<f\b([^>]*)>([\s\S]*?)<\/f>|<f\b([^>]*)\/>/.exec(inner);
          const fAttrs = (fTag?.[1] ?? fTag?.[3] ?? '') as string;
          const fText = decodeXml(fTag?.[2] ?? '');
          if (/t="shared"/.test(fAttrs)) cell.sharedFormula = attr(fAttrs, 'ref') ?? fText;
          else cell.formulaText = fText;
        }
        if (style?.style) cell.style = style.style;
        if (error) cell.error = true;
        if (style?.numFmt && style.numFmt !== 'General') cell.numFmt = style.numFmt;
        if (style?.locked !== undefined) cell.locked = style.locked;
        const link = hyperlinks.get(ref);
        if (link) cell.hyperlink = link;
        cells.set(letters[1] as string, cell);
      }
      if (cells.size) rows.set(rn, cells);
    }

    const validations: ExcelReadSheet['validations'] = [];
    for (const m of xml.matchAll(/<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/g)) {
      const type = attr(m[1] as string, 'type') ?? 'none';
      if (!['list', 'whole', 'decimal', 'date', 'time', 'textLength', 'none'].includes(type)) {
        throw new ExcelEngineError('unknown_element', `sheet "${def.name}" holds a validation the engine does not know: ${type}`);
      }
      const vAttrs = m[1] as string;
      const range = attr(vAttrs, 'sqref') ?? '';
      const formula1 = decodeXml(/<formula1>([\s\S]*?)<\/formula1>/.exec(m[2] as string)?.[1] ?? '') || undefined;
      const formula2 = decodeXml(/<formula2>([\s\S]*?)<\/formula2>/.exec(m[2] as string)?.[1] ?? '') || undefined;
      if (!legacy) {
        if (!range) throw new ExcelEngineError('invalid_xml', `sheet "${def.name}" holds a validation with no range`);
        for (const token of range.split(/\s+/)) checkRangeToken(token, def.name);
        if (formula1) checkValidationFormula(formula1, `sheet "${def.name}"`);
        if (formula2) checkValidationFormula(formula2, `sheet "${def.name}"`);
      }
      validations.push({
        range, type, formula1, formula2,
        allowBlank: attr(vAttrs, 'allowBlank') === undefined ? undefined : !/^(?:0|false)$/.test(attr(vAttrs, 'allowBlank') as string),
        operator: attr(vAttrs, 'operator'),
        showErrorMessage: attr(vAttrs, 'showErrorMessage') === undefined ? undefined : !/^(?:0|false)$/.test(attr(vAttrs, 'showErrorMessage') as string),
        errorStyle: attr(vAttrs, 'errorStyle'),
        errorTitle: attr(vAttrs, 'errorTitle'),
        error: attr(vAttrs, 'error'),
        promptTitle: attr(vAttrs, 'promptTitle'),
        prompt: attr(vAttrs, 'prompt'),
      });
    }
    if (!legacy) {
      for (const m of xml.matchAll(/<cfRule\b([^>]*)>([\s\S]*?)<\/cfRule>/g)) {
        const type = attr(m[1] as string, 'type');
        if (type !== undefined && !['cellIs', 'colorScale', 'dataBar', 'iconSet', 'top10', 'uniqueValues', 'duplicateValues', 'containsText', 'notContainsText', 'beginsWith', 'endsWith', 'containsBlanks', 'notContainsBlanks', 'containsErrors', 'notContainsErrors', 'timePeriod', 'aboveAverage'].includes(type)) {
          throw new ExcelEngineError('unknown_element', `sheet "${def.name}" holds a conditional format the engine does not know: ${type}`);
        }
        for (const f of (m[2] as string).matchAll(/<formula>([\s\S]*?)<\/formula>/g)) {
          checkValidationFormula(decodeXml(f[1] as string), `sheet "${def.name}"`);
        }
      }
    }
    const merges = [...xml.matchAll(/<mergeCell\b[^>]*>/g)].map((m) => attr(m[0], 'ref') ?? '');
    const autoFilter = /<autoFilter\b[^>]*>/.exec(xml)?.[0];
    const autoFilterRef = autoFilter ? attr(autoFilter, 'ref') : undefined;
    if (!legacy) {
      const mergedCells = new Set<string>();
      for (const merge of merges) {
        const { from, to } = checkRangeToken(merge, def.name);
        if ((to.row - from.row + 1) * (to.col - from.col + 1) > 1000000) {
          throw new ExcelEngineError('size_or_rows_exceeded', `sheet "${def.name}" holds a merged range larger than the limit`);
        }
        for (let r = from.row; r <= to.row; r++) {
          for (let c = from.col; c <= to.col; c++) {
            const key = `${r}:${c}`;
            if (mergedCells.has(key)) throw new ExcelEngineError('invalid_xml', `sheet "${def.name}" holds overlapping merged ranges`);
            mergedCells.add(key);
          }
        }
      }
      if (autoFilterRef !== undefined) checkRangeToken(autoFilterRef, def.name);
    }
    const pane = /<pane\b([^>]*)\/>/.exec(xml)?.[1];
    const pageSetup = /<pageSetup\b([^>]*)\/>/.exec(xml)?.[1];
    const columns: ExcelReadSheet['columns'] = [];
    for (const m of xml.matchAll(/<col\b([^>]*)\/>/g)) {
      const min = Number(attr(m[1] as string, 'min') ?? '0');
      const max = Number(attr(m[1] as string, 'max') ?? '0');
      const width = Number(attr(m[1] as string, 'width') ?? '');
      const colStyle = styles[Number(attr(m[1] as string, 'style') ?? '-1')]?.style;
      for (let c = min; c >= 1 && c <= Math.min(max, MAX_COL); c++) {
        columns[c - 1] = {
          width: Number.isFinite(width) && width > 0 ? width : undefined,
          hidden: /hidden="(?:1|true)"/.test(m[1] as string) || undefined,
          style: colStyle,
        };
      }
    }
    const rowHeights = new Map<number, number>();
    for (const m of xml.matchAll(/<row\b([^>]*)>/g)) {
      const rn = Number(attr(m[1] as string, 'r') ?? '');
      const ht = Number(attr(m[1] as string, 'ht') ?? '');
      if (Number.isFinite(rn) && rn >= 1 && Number.isFinite(ht) && ht > 0) rowHeights.set(rn, ht);
    }
    const hf = /<headerFooter\b([^>]*)>([\s\S]*?)<\/headerFooter>/.exec(xml);
    const hfText = (tag: string): string | undefined => {
      const v = hf ? new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(hf[2] as string)?.[1] : undefined;
      return v === undefined ? undefined : decodeXml(v);
    };
    const headerFooter: ExcelModelHeaderFooter | undefined = hf
      ? {
          oddHeader: hfText('oddHeader'), oddFooter: hfText('oddFooter'),
          evenHeader: hfText('evenHeader'), evenFooter: hfText('evenFooter'),
          firstHeader: hfText('firstHeader'), firstFooter: hfText('firstFooter'),
          differentFirst: /differentFirst="(?:1|true)"/.test(hf[1] as string) || undefined,
          differentOddEven: /differentOddEven="(?:1|true)"/.test(hf[1] as string) || undefined,
        }
      : undefined;
    const protectionTag = /<sheetProtection\b([^>]*)\/>/.exec(xml)?.[1];
    const allow = (name: string): boolean | undefined => {
      if (!protectionTag) return undefined;
      const v = attr(protectionTag, name);
      return v === undefined ? undefined : /^(?:0|false)$/.test(v);
    };
    const protectionOptions: ExcelModelProtectOptions | undefined = protectionTag
      ? {
          selectLockedCells: allow('selectLockedCells'), selectUnlockedCells: allow('selectUnlockedCells'),
          formatCells: allow('formatCells'), formatColumns: allow('formatColumns'), formatRows: allow('formatRows'),
          insertColumns: allow('insertColumns'), insertRows: allow('insertRows'), insertHyperlinks: allow('insertHyperlinks'),
          deleteColumns: allow('deleteColumns'), deleteRows: allow('deleteRows'),
          sort: allow('sort'), autoFilter: allow('autoFilter'), pivotTables: allow('pivotTables'),
          editObjects: allow('objects'), editScenarios: allow('scenarios'),
        }
      : undefined;
    const sheetIndex = sheetDefs.findIndex((d) => d.name === def.name);
    const titlesDef = [...workbookXml.matchAll(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g)]
      .find((m) => attr(m[1] as string, 'name') === '_xlnm.Print_Titles' && Number(attr(m[1] as string, 'localSheetId') ?? '-1') === sheetIndex);
    const titlesText = titlesDef ? decodeXml(titlesDef[2] as string) : '';
    const printTitlesRows = /\$(\d+):\$(\d+)/.exec(titlesText)?.slice(1).join(':');
    const printTitlesCols = /\$([A-Z]+):\$([A-Z]+)/.exec(titlesText)?.slice(1).join(':');
    sheets.push({
      name: def.name,
      state: def.state,
      rows,
      merges,
      autoFilter: autoFilterRef,
      rightToLeft: /<sheetView\b[^>]*rightToLeft="(?:1|true)"/.test(xml),
      freeze: pane && /state="frozen"/.test(pane)
        ? { x: Number(attr(pane, 'xSplit') ?? '0'), y: Number(attr(pane, 'ySplit') ?? '0') }
        : undefined,
      tabColor: /<tabColor\b[^>]*rgb="([0-9A-Fa-f]{8})"/.exec(xml)?.[1],
      protected: /<sheetProtection\b[^>]*sheet="(?:1|true)"/.test(xml),
      validations,
      print: pageSetup || printTitlesRows || printTitlesCols
        ? {
            ...(pageSetup && attr(pageSetup, 'orientation') ? { orientation: attr(pageSetup, 'orientation') } : {}),
            ...(pageSetup && Number(attr(pageSetup, 'paperSize') ?? '') ? { paperSize: Number(attr(pageSetup, 'paperSize')) } : {}),
            ...(pageSetup && attr(pageSetup, 'fitToWidth') !== undefined ? { fitToWidth: Number(attr(pageSetup, 'fitToWidth')) } : {}),
            ...(pageSetup && attr(pageSetup, 'fitToHeight') !== undefined ? { fitToHeight: Number(attr(pageSetup, 'fitToHeight')) } : {}),
            ...(printTitlesRows ? { printTitlesRows } : {}),
            ...(printTitlesCols ? { printTitlesCols } : {}),
          }
        : undefined,
      columns: columns.length ? columns : undefined,
      rowHeights: rowHeights.size ? rowHeights : undefined,
      headerFooter,
      protectionOptions,
    });
  }

  const properties: Record<string, string> = {};
  const core = part('docProps/core.xml') ?? '';
  for (const [key, tag] of [['title', 'dc:title'], ['creator', 'dc:creator'], ['lastModifiedBy', 'cp:lastModifiedBy'], ['created', 'dcterms:created'], ['modified', 'dcterms:modified']] as const) {
    const v = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(core)?.[1];
    if (v) properties[key] = decodeXml(v);
  }
  const identity: Record<string, string> = {};
  const custom = part('docProps/custom.xml') ?? '';
  for (const m of custom.matchAll(/<property\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/property>/g)) {
    const v = /<vt:[a-z0-9]+>([\s\S]*?)<\/vt:[a-z0-9]+>/i.exec(m[2] as string)?.[1];
    if (v !== undefined) identity[decodeXml(m[1] as string)] = decodeXml(v);
  }
  const identitySheet = sheets.find((s) => s.state === 'veryHidden' && (s.name === '_identity' || s.name === '_tpl'));
  if (identitySheet) {
    for (const cells of identitySheet.rows.values()) {
      const k = cells.get('A')?.value;
      const v = cells.get('B')?.value;
      if (typeof k === 'string' && k && v !== null && v !== undefined && !(k in identity)) {
        identity[k] = v instanceof Date ? v.toISOString() : String(v);
      }
    }
  }

  return { sheets, sheetNames: sheetDefs.map((s) => s.name), properties, identity, structureProtected };
}

/** One sheet as plain row arrays of values (dates stay Date objects), for import and report code. */
export function sheetValues(sheet: ExcelReadSheet): (string | number | boolean | Date | null)[][] {
  const maxRow = Math.max(0, ...sheet.rows.keys());
  const out: (string | number | boolean | Date | null)[][] = [];
  for (let r = 1; r <= maxRow; r++) {
    const cells = sheet.rows.get(r);
    const width = cells ? Math.max(0, ...[...cells.keys()].map(colIndex)) : 0;
    const row: (string | number | boolean | Date | null)[] = [];
    for (let c = 1; c <= width; c++) row.push(cells?.get(colLetter(c))?.value ?? null);
    out.push(row);
  }
  return out;
}

/* ------------------------------------------------------------------ workbook model
 *
 * The imperative face of the one engine: the workbook/sheet/row/cell model every template, import,
 * export and report surface builds and reads through the gateway. It is not a second engine: writing
 * converts the model to the declarative input above and serialises it with `writeExcelWorkbook`;
 * reading parses with `readExcelWorkbook` (formula cells reported, never evaluated) and lifts the
 * result into the model, styles included, so a workbook the product generated can be reopened,
 * extended and written again (the weekly pack) without losing its formatting. The streaming writer
 * serialises each committed row to a temporary sheet part at once, so the large Master export keeps
 * no rows in memory.
 */

export interface ExcelModelColor { argb?: string; theme?: number; tint?: number }
export interface ExcelModelFont {
  name?: string; size?: number; bold?: boolean; italic?: boolean; strike?: boolean;
  underline?: boolean | 'single' | 'double' | 'singleAccounting' | 'doubleAccounting';
  color?: ExcelModelColor; vertAlign?: 'baseline' | 'superscript' | 'subscript'; charset?: number;
}
export interface ExcelModelFill { type?: 'pattern'; pattern?: ExcelFill['pattern']; fgColor?: ExcelModelColor; bgColor?: ExcelModelColor }
interface ExcelModelBorderSide { style?: ExcelBorderSide['style']; color?: ExcelModelColor }
export interface ExcelModelBorder {
  top?: ExcelModelBorderSide; left?: ExcelModelBorderSide; bottom?: ExcelModelBorderSide;
  right?: ExcelModelBorderSide; diagonal?: ExcelModelBorderSide; diagonalUp?: boolean; diagonalDown?: boolean;
}
export interface ExcelModelAlignment {
  horizontal?: ExcelAlignment['horizontal'];
  /** 'middle' is the alias the surfaces use for the OOXML 'center'. */
  vertical?: ExcelAlignment['vertical'] | 'middle';
  wrapText?: boolean; shrinkToFit?: boolean; indent?: number; textRotation?: number; readingOrder?: 0 | 1 | 2;
}
export interface ExcelModelProtection { locked?: boolean; hidden?: boolean }
export interface ExcelModelStyle {
  font?: ExcelModelFont; fill?: ExcelModelFill; border?: ExcelModelBorder;
  alignment?: ExcelModelAlignment; numFmt?: string; protection?: ExcelModelProtection;
}
export type ExcelModelCellValue =
  | string | number | boolean | Date | null | undefined
  | { richText: { text: string; font?: ExcelModelFont }[] }
  | { text: string; hyperlink: string; tooltip?: string }
  | { formula: string; result?: string | number | boolean | Date | null }
  | { sharedFormula: string; result?: string | number | boolean | Date | null }
  | { error: string };
export interface ExcelModelDataValidation {
  type: 'list' | 'whole' | 'decimal' | 'date' | 'time' | 'textLength' | 'any' | 'custom';
  allowBlank?: boolean;
  formulae?: (string | number | Date)[];
  operator?: ExcelValidation['operator'];
  showDropDown?: boolean; showErrorMessage?: boolean; showInputMessage?: boolean;
  errorStyle?: 'stop' | 'warning' | 'information';
  errorTitle?: string; error?: string; promptTitle?: string; prompt?: string;
}
export interface ExcelModelSheetView {
  state?: 'frozen' | 'normal'; xSplit?: number; ySplit?: number;
  rightToLeft?: boolean; showGridLines?: boolean; zoomScale?: number; activeCell?: string;
}
export interface ExcelModelPageSetup {
  orientation?: 'portrait' | 'landscape'; paperSize?: number;
  fitToPage?: boolean; fitToWidth?: number; fitToHeight?: number; scale?: number;
  printArea?: string; printTitlesRow?: string; printTitlesColumn?: string;
  horizontalCentered?: boolean; verticalCentered?: boolean; gridLines?: boolean; headings?: boolean;
  margins?: ExcelPrintSetup['margins'];
}
export interface ExcelModelHeaderFooter {
  oddHeader?: string; oddFooter?: string; evenHeader?: string; evenFooter?: string;
  firstHeader?: string; firstFooter?: string; differentFirst?: boolean; differentOddEven?: boolean;
}
export interface ExcelModelProtectOptions {
  selectLockedCells?: boolean; selectUnlockedCells?: boolean;
  formatCells?: boolean; formatColumns?: boolean; formatRows?: boolean;
  insertColumns?: boolean; insertRows?: boolean; insertHyperlinks?: boolean;
  deleteColumns?: boolean; deleteRows?: boolean; sort?: boolean; autoFilter?: boolean;
  pivotTables?: boolean; editObjects?: boolean; editScenarios?: boolean;
}
export interface ExcelModelColumnDef {
  header?: string; key?: string; width?: number; hidden?: boolean; outlineLevel?: number;
  style?: ExcelModelStyle; bestFit?: boolean;
}
export interface ExcelModelWorksheetOptions {
  properties?: { tabColor?: ExcelModelColor; outlineSummaryBelow?: boolean };
  views?: ExcelModelSheetView[];
  pageSetup?: ExcelModelPageSetup;
  headerFooter?: ExcelModelHeaderFooter;
  state?: 'visible' | 'hidden' | 'veryHidden';
}

const modelColor = (c: ExcelModelColor | undefined): string | undefined => c?.argb;
const toModelFont = (f: ExcelFont | undefined): ExcelModelFont | undefined => {
  if (!f) return undefined;
  const out: ExcelModelFont = { ...f, color: f.color ? { argb: f.color } : undefined };
  if (out.color === undefined) delete out.color;
  return out;
};
const fromModelFont = (f: ExcelModelFont | undefined): ExcelFont | undefined => {
  if (!f) return undefined;
  const { color, ...rest } = f;
  return { ...rest, ...(color?.argb ? { color: color.argb } : {}) };
};
function fromModelStyle(s: ExcelModelStyle | undefined): ExcelStyle | undefined {
  if (!s) return undefined;
  const side = (x: ExcelModelBorderSide | undefined): ExcelBorderSide | undefined =>
    x ? { style: x.style, ...(x.color?.argb ? { color: x.color.argb } : {}) } : undefined;
  const out: ExcelStyle = {};
  if (s.font) out.font = fromModelFont(s.font);
  if (s.fill) out.fill = { pattern: s.fill.pattern ?? 'solid', fgColor: modelColor(s.fill.fgColor), bgColor: modelColor(s.fill.bgColor) };
  if (s.border) {
    out.border = {
      top: side(s.border.top), left: side(s.border.left), bottom: side(s.border.bottom),
      right: side(s.border.right), diagonal: side(s.border.diagonal),
      diagonalUp: s.border.diagonalUp, diagonalDown: s.border.diagonalDown,
    };
  }
  if (s.alignment) {
    out.alignment = { ...s.alignment, vertical: (s.alignment.vertical === 'middle' ? 'center' : s.alignment.vertical) as ExcelAlignment['vertical'] };
  }
  if (s.numFmt) out.numFmt = s.numFmt;
  if (s.protection?.locked !== undefined) out.locked = s.protection.locked;
  if (s.protection?.hidden !== undefined) out.hidden = s.protection.hidden;
  return out;
}
function toModelStyle(s: ExcelStyle | undefined): ExcelModelStyle | undefined {
  if (!s) return undefined;
  const side = (x: ExcelBorderSide | undefined): ExcelModelBorderSide | undefined =>
    x ? { style: x.style, ...(x.color ? { color: { argb: x.color } } : {}) } : undefined;
  const out: ExcelModelStyle = {};
  if (s.font) out.font = toModelFont(s.font);
  if (s.fill) out.fill = { type: 'pattern', pattern: s.fill.pattern, fgColor: s.fill.fgColor ? { argb: s.fill.fgColor } : undefined, bgColor: s.fill.bgColor ? { argb: s.fill.bgColor } : undefined };
  if (s.border) out.border = { top: side(s.border.top), left: side(s.border.left), bottom: side(s.border.bottom), right: side(s.border.right), diagonal: side(s.border.diagonal), diagonalUp: s.border.diagonalUp, diagonalDown: s.border.diagonalDown };
  if (s.alignment) {
    out.alignment = { ...s.alignment, vertical: s.alignment.vertical };
  }
  if (s.numFmt) out.numFmt = s.numFmt;
  if (s.locked !== undefined || s.hidden !== undefined) out.protection = { locked: s.locked, hidden: s.hidden };
  return out;
}

/** The kind of value a model cell holds, numbered as the surfaces have always read it. */
export const ExcelCellValueType = {
  Null: 0, Merge: 1, Number: 2, String: 3, Date: 4, Hyperlink: 5,
  Formula: 6, SharedString: 7, RichText: 8, Boolean: 9, Error: 10,
} as const;
export type ExcelCellValueType = (typeof ExcelCellValueType)[keyof typeof ExcelCellValueType];

export class ExcelCellModel {
  value: ExcelModelCellValue = null;
  font?: ExcelModelFont;
  fill?: ExcelModelFill;
  border?: ExcelModelBorder;
  alignment?: ExcelModelAlignment;
  protection?: ExcelModelProtection;
  numFmt = 'General';
  dataValidation?: ExcelModelDataValidation;
  constructor(readonly row: number, readonly col: number) {}
  get address(): string { return cellRef(this.row, this.col); }
  /** The kind of the held value; a formula-looking string is String, never Formula. */
  get type(): ExcelCellValueType {
    const v = this.value;
    if (v === null || v === undefined) return ExcelCellValueType.Null;
    if (typeof v === 'string') return ExcelCellValueType.String;
    if (typeof v === 'number') return ExcelCellValueType.Number;
    if (typeof v === 'boolean') return ExcelCellValueType.Boolean;
    if (v instanceof Date) return ExcelCellValueType.Date;
    if ('formula' in v || 'sharedFormula' in v) return ExcelCellValueType.Formula;
    if ('error' in v) return ExcelCellValueType.Error;
    if ('richText' in v) return ExcelCellValueType.RichText;
    return ExcelCellValueType.Hyperlink;
  }
  /** The formula text of a formula cell, undefined for a value cell. */
  get formula(): string | undefined {
    const v = this.value;
    return v !== null && typeof v === 'object' && !(v instanceof Date) && 'formula' in v ? v.formula : undefined;
  }
  /** The cell as plain text: rich text joined, a hyperlink's text, a formula's cached result. */
  get text(): string {
    const v = this.value;
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (v instanceof Date) return v.toISOString();
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return v.text;
    if ('error' in v) return v.error;
    const result = (v as { result?: unknown }).result;
    return result === null || result === undefined ? '' : result instanceof Date ? result.toISOString() : String(result);
  }
  get style(): ExcelModelStyle {
    return { font: this.font, fill: this.fill, border: this.border, alignment: this.alignment, protection: this.protection, numFmt: this.numFmt === 'General' ? undefined : this.numFmt };
  }
  set style(s: ExcelModelStyle) {
    this.font = s.font; this.fill = s.fill; this.border = s.border; this.alignment = s.alignment;
    this.protection = s.protection; if (s.numFmt) this.numFmt = s.numFmt;
  }
  /** The declarative cell the writer serialises; a formula cell is refused, never written or evaluated. */
  toInput(rowStyle: ExcelModelStyle | undefined): ExcelCellInput {
    const merged: ExcelModelStyle = {
      font: this.font ?? rowStyle?.font, fill: this.fill ?? rowStyle?.fill,
      border: this.border ?? rowStyle?.border, alignment: this.alignment ?? rowStyle?.alignment,
      protection: this.protection ?? rowStyle?.protection,
      numFmt: this.numFmt !== 'General' ? this.numFmt : rowStyle?.numFmt,
    };
    const style = fromModelStyle(merged);
    const hasStyle = style && Object.keys(style).length > 0;
    const v = this.value;
    if (v === null || v === undefined) return hasStyle ? { value: null, style } : null;
    if (typeof v === 'object' && !(v instanceof Date)) {
      if ('formula' in v || 'sharedFormula' in v) {
        return invalid(`cell ${this.address} holds a formula; the engine writes values only`);
      }
      if ('error' in v) return { value: v.error, style };
      if ('richText' in v) {
        return { richText: v.richText.map((r) => ({ text: r.text, font: fromModelFont(r.font) })), style };
      }
      return { value: v.text, hyperlink: v.hyperlink, tooltip: v.tooltip, style };
    }
    return hasStyle ? { value: v, style } : v;
  }
}

export class ExcelRowModel {
  private cells = new Map<number, ExcelCellModel>();
  font?: ExcelModelFont;
  fill?: ExcelModelFill;
  border?: ExcelModelBorder;
  alignment?: ExcelModelAlignment;
  protection?: ExcelModelProtection;
  height?: number;
  hidden = false;
  outlineLevel?: number;
  /** Set by the streaming writer: serialises and frees the row. A no-op on a buffered sheet. */
  onCommit: (() => void) | null = null;
  constructor(readonly number: number) {}
  getCell(col: number | string): ExcelCellModel {
    let c: number;
    if (typeof col === 'string') {
      // Drop a trailing row number with a plain scan (the /\d+$/ regex was
      // flagged for super-linear backtracking, Sonar S8786).
      let end = col.length;
      while (end > 0 && col.charCodeAt(end - 1) >= 48 && col.charCodeAt(end - 1) <= 57) end -= 1;
      c = colIndex(col.slice(0, end));
    } else {
      c = col;
    }
    if (!Number.isInteger(c) || c < 1 || c > MAX_COL) invalid(`column ${String(col)} is out of range`);
    let cell = this.cells.get(c);
    if (!cell) { cell = new ExcelCellModel(this.number, c); this.cells.set(c, cell); }
    return cell;
  }
  peekCell(col: number): ExcelCellModel | undefined { return this.cells.get(col); }
  get cellCount(): number {
    let max = 0;
    for (const [c, cell] of this.cells) if (cell.value !== null && cell.value !== undefined) max = Math.max(max, c);
    return max;
  }
  get actualCellCount(): number {
    let n = 0;
    for (const cell of this.cells.values()) if (cell.value !== null && cell.value !== undefined) n++;
    return n;
  }
  /** The row's values indexed by column number: index 0 is always undefined, index 1 is column A. */
  get values(): ExcelModelCellValue[] {
    const out: ExcelModelCellValue[] = [undefined];
    for (let c = 1; c <= this.cellCount; c++) out.push(this.cells.get(c)?.value ?? null);
    return out;
  }
  set values(vals: ExcelModelCellValue[]) {
    vals.forEach((v, i) => { if (v !== undefined) this.getCell(i + 1).value = v; });
  }
  eachCell(
    optionsOrCb: { includeEmpty?: boolean } | ((cell: ExcelCellModel, col: number) => void),
    maybeCb?: (cell: ExcelCellModel, col: number) => void,
  ): void {
    const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
    const includeEmpty = typeof optionsOrCb === 'object' && optionsOrCb.includeEmpty === true;
    if (!cb) return;
    if (includeEmpty) {
      const max = Math.max(0, ...this.cells.keys());
      for (let c = 1; c <= max; c++) cb(this.getCell(c), c);
      return;
    }
    for (const c of [...this.cells.keys()].sort((a, b) => a - b)) {
      const cell = this.cells.get(c) as ExcelCellModel;
      if (cell.value !== null && cell.value !== undefined) cb(cell, c);
    }
  }
  get style(): ExcelModelStyle {
    return { font: this.font, fill: this.fill, border: this.border, alignment: this.alignment, protection: this.protection };
  }
  commit(): void { this.onCommit?.(); }
  /** Frees the cells after a streaming commit; the row number stays. */
  clear(): void { this.cells.clear(); }
  maxCol(): number { return Math.max(0, ...this.cells.keys()); }
  cellAt(col: number): ExcelCellModel | undefined { return this.cells.get(col); }
}

export class ExcelColumnModel {
  width?: number;
  hidden = false;
  outlineLevel?: number;
  style?: ExcelModelStyle;
  key?: string;
  header?: string;
  bestFit?: boolean;
  constructor(readonly number: number, private readonly rowsOf?: () => Map<number, ExcelRowModel>) {}
  get letter(): string { return colLetter(this.number); }
  /** Visits this column's cells in row order, as the row face visits a row's cells. */
  eachCell(
    optionsOrCb: { includeEmpty?: boolean } | ((cell: ExcelCellModel, row: number) => void),
    maybeCb?: (cell: ExcelCellModel, row: number) => void,
  ): void {
    const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
    const includeEmpty = typeof optionsOrCb === 'object' && optionsOrCb.includeEmpty === true;
    if (!cb || !this.rowsOf) return;
    const rows = this.rowsOf();
    const last = Math.max(0, ...rows.keys());
    for (let n = 1; n <= last; n++) {
      const cell = rows.get(n)?.peekCell(this.number);
      if (!cell) { if (includeEmpty) cb((rows.get(n) ?? new ExcelRowModel(n)).getCell(this.number), n); continue; }
      if (!includeEmpty && (cell.value === null || cell.value === undefined)) continue;
      cb(cell, n);
    }
  }
}

export class ExcelWorksheetModel {
  state: 'visible' | 'hidden' | 'veryHidden' = 'visible';
  views: ExcelModelSheetView[] = [];
  pageSetup: ExcelModelPageSetup = {};
  headerFooter: ExcelModelHeaderFooter = {};
  properties: { tabColor?: ExcelModelColor; outlineSummaryBelow?: boolean } = {};
  autoFilter: string | { from: string | { row: number; column: number }; to: string | { row: number; column: number } } | undefined;
  readonly dataValidations: { add: (range: string, v: ExcelModelDataValidation) => void; model: Record<string, ExcelModelDataValidation> };
  private rows = new Map<number, ExcelRowModel>();
  private cols = new Map<number, ExcelColumnModel>();
  private merges: string[] = [];
  private protection: { password: string; options: ExcelModelProtectOptions } | null = null;
  /** Streaming hook: rows are handed over on commit instead of being kept. */
  streamRow: ((row: ExcelRowModel) => void) | null = null;
  private streamedMaxRow = 0;
  private streamedMaxCol = 0;

  constructor(public name: string, options: ExcelModelWorksheetOptions = {}) {
    if (options.properties) this.properties = { ...options.properties };
    if (options.views) this.views = options.views.map((v) => ({ ...v }));
    if (options.pageSetup) this.pageSetup = { ...options.pageSetup };
    if (options.headerFooter) this.headerFooter = { ...options.headerFooter };
    if (options.state) this.state = options.state;
    const model: Record<string, ExcelModelDataValidation> = {};
    this.dataValidations = {
      model,
      add: (range: string, v: ExcelModelDataValidation) => { model[range] = v; },
    };
  }

  getRow(n: number): ExcelRowModel {
    if (!Number.isInteger(n) || n < 1 || n > MAX_ROW) invalid(`row ${n} is out of range`);
    let row = this.rows.get(n);
    if (!row) {
      const created = new ExcelRowModel(n);
      row = created;
      if (this.streamRow) {
        const sink = this.streamRow;
        created.onCommit = () => {
          this.streamedMaxRow = Math.max(this.streamedMaxRow, created.number);
          this.streamedMaxCol = Math.max(this.streamedMaxCol, created.maxCol());
          sink(created);
          created.clear();
          this.rows.delete(created.number);
        };
      }
      this.rows.set(n, created);
    }
    return row;
  }
  peekRow(n: number): ExcelRowModel | undefined { return this.rows.get(n); }
  getCell(address: string): ExcelCellModel;
  getCell(row: number, col: number): ExcelCellModel;
  getCell(a: string | number, b?: number): ExcelCellModel {
    if (typeof a === 'string') {
      const { row, col } = parseCellRef(a);
      return this.getRow(row).getCell(col);
    }
    return this.getRow(a).getCell(b as number);
  }
  addRow(values: ExcelModelCellValue[] | Record<string, ExcelModelCellValue>): ExcelRowModel {
    const row = this.getRow(this.rowCount + 1);
    if (Array.isArray(values)) {
      values.forEach((v, i) => { if (v !== undefined) row.getCell(i + 1).value = v; });
    } else {
      for (const col of this.cols.values()) {
        if (col.key && values[col.key] !== undefined) row.getCell(col.number).value = values[col.key];
      }
    }
    return row;
  }
  addRows(rows: (ExcelModelCellValue[] | Record<string, ExcelModelCellValue>)[]): ExcelRowModel[] {
    return rows.map((r) => this.addRow(r));
  }
  getColumn(col: number | string): ExcelColumnModel {
    const c = typeof col === 'string' ? colIndex(col) : col;
    if (!Number.isInteger(c) || c < 1 || c > MAX_COL) invalid(`column ${String(col)} is out of range`);
    let column = this.cols.get(c);
    if (!column) { column = new ExcelColumnModel(c, () => this.rows); this.cols.set(c, column); }
    return column;
  }
  get columns(): ExcelColumnModel[] {
    const max = Math.max(0, ...this.cols.keys(), ...[...this.rows.values()].map((r) => r.maxCol()), this.streamedMaxCol);
    const out: ExcelColumnModel[] = [];
    for (let c = 1; c <= max; c++) out.push(this.getColumn(c));
    return out;
  }
  set columns(defs: ExcelModelColumnDef[]) {
    defs.forEach((def, i) => {
      const col = this.getColumn(i + 1);
      if (def.width !== undefined) col.width = def.width;
      if (def.hidden !== undefined) col.hidden = def.hidden;
      if (def.outlineLevel !== undefined) col.outlineLevel = def.outlineLevel;
      if (def.style) col.style = def.style;
      if (def.key) col.key = def.key;
      if (def.bestFit !== undefined) col.bestFit = def.bestFit;
      if (def.header !== undefined) {
        col.header = def.header;
        this.getRow(1).getCell(i + 1).value = def.header;
      }
    });
  }
  get rowCount(): number { return Math.max(this.streamedMaxRow, 0, ...this.rows.keys()); }
  get actualRowCount(): number {
    let n = 0;
    for (const row of this.rows.values()) if (row.actualCellCount > 0) n++;
    return n;
  }
  get columnCount(): number {
    return Math.max(this.streamedMaxCol, 0, ...this.cols.keys(), ...[...this.rows.values()].map((r) => r.cellCount));
  }
  eachRow(
    optionsOrCb: { includeEmpty?: boolean } | ((row: ExcelRowModel, rowNumber: number) => void),
    maybeCb?: (row: ExcelRowModel, rowNumber: number) => void,
  ): void {
    const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
    const includeEmpty = typeof optionsOrCb === 'object' && optionsOrCb.includeEmpty === true;
    if (!cb) return;
    const last = this.rowCount;
    for (let n = 1; n <= last; n++) {
      const row = this.rows.get(n);
      if (!row) { if (includeEmpty) cb(this.getRow(n), n); continue; }
      if (!includeEmpty && row.actualCellCount === 0) continue;
      cb(row, n);
    }
  }
  mergeCells(range: string): void;
  mergeCells(top: number, left: number, bottom: number, right: number): void;
  mergeCells(a: string | number, b?: number, c?: number, d?: number): void {
    const range = typeof a === 'string' ? a : `${cellRef(a, b as number)}:${cellRef(c as number, d as number)}`;
    parseRange(range);
    if (!this.merges.includes(range)) this.merges.push(range);
  }
  get mergedRanges(): string[] { return [...this.merges]; }
  /** The sheet's structural model as the surfaces read it: the merged ranges. */
  get model(): { merges: string[] } { return { merges: this.mergedRanges }; }
  /** Every row's values indexed by row number, each row indexed by column number (index 0 undefined). */
  getSheetValues(): ExcelModelCellValue[][] {
    const out: ExcelModelCellValue[][] = [];
    for (let n = 1; n <= this.rowCount; n++) out[n] = this.rows.get(n)?.values ?? [undefined];
    return out;
  }
  setMergedRanges(ranges: string[]): void { this.merges = [...ranges]; }
  async protect(password: string, options: ExcelModelProtectOptions = {}): Promise<void> {
    this.protection = { password, options: { ...options } };
  }
  async unprotect(): Promise<void> { this.protection = null; }
  get sheetProtection(): { password: string; options: ExcelModelProtectOptions } | null { return this.protection; }
  setSheetProtection(p: { password: string; options: ExcelModelProtectOptions } | null): void { this.protection = p; }
  /** Streaming sheet commit; a no-op on a buffered sheet. Set by the streaming writer. */
  onCommit: (() => Promise<void>) | null = null;
  async commit(): Promise<void> { await this.onCommit?.(); }

  /** The declarative sheet the writer serialises. */
  toSheetInput(): ExcelSheet {
    const maxRow = this.rowCount;
    const rows: ExcelRowInput[] = [];
    for (let n = 1; n <= maxRow; n++) {
      const row = this.rows.get(n);
      if (!row) { rows.push([]); continue; }
      const cells: ExcelCellInput[] = [];
      for (let c = 1; c <= row.maxCol(); c++) {
        const cell = row.cellAt(c);
        cells.push(cell ? cell.toInput(row.style) : null);
      }
      const hasRowStyle = row.font || row.fill || row.border || row.alignment || row.protection;
      rows.push({
        cells,
        height: row.height,
        hidden: row.hidden || undefined,
        outlineLevel: row.outlineLevel,
        style: hasRowStyle ? fromModelStyle(row.style) : undefined,
      });
    }
    const view = this.views[0];
    const freeze = view && (view.state === 'frozen' || view.xSplit || view.ySplit)
      ? { x: view.xSplit ?? 0, y: view.ySplit ?? 0 }
      : undefined;
    const validations = this.collectValidations();
    const filterRef = (end: string | { row: number; column: number }): string =>
      typeof end === 'string' ? end : cellRef(end.row, end.column);
    return {
      name: this.name,
      state: this.state,
      tabColor: this.properties.tabColor?.argb,
      rightToLeft: view?.rightToLeft,
      showGridLines: view?.showGridLines,
      zoom: view?.zoomScale,
      freeze: freeze && (freeze.x || freeze.y) ? freeze : undefined,
      selection: view?.activeCell,
      columns: this.columns.map((col) => ({
        width: col.width, hidden: col.hidden || undefined, outlineLevel: col.outlineLevel,
        style: fromModelStyle(col.style), bestFit: col.bestFit,
      })),
      rows,
      merges: this.merges.length ? [...this.merges] : undefined,
      autoFilter: this.autoFilter
        ? typeof this.autoFilter === 'string' ? this.autoFilter : `${filterRef(this.autoFilter.from)}:${filterRef(this.autoFilter.to)}`
        : undefined,
      validations: validations.length ? validations : undefined,
      print: {
        orientation: this.pageSetup.orientation,
        paperSize: this.pageSetup.paperSize,
        fitToPage: this.pageSetup.fitToPage,
        fitToWidth: this.pageSetup.fitToWidth,
        fitToHeight: this.pageSetup.fitToHeight,
        scale: this.pageSetup.scale,
        printArea: this.pageSetup.printArea,
        printTitlesRows: this.pageSetup.printTitlesRow,
        printTitlesCols: this.pageSetup.printTitlesColumn,
        horizontalCentered: this.pageSetup.horizontalCentered,
        verticalCentered: this.pageSetup.verticalCentered,
        gridLines: this.pageSetup.gridLines,
        headings: this.pageSetup.headings,
        margins: this.pageSetup.margins,
        header: this.headerFooter.oddHeader,
        footer: this.headerFooter.oddFooter,
        firstHeader: this.headerFooter.firstHeader,
        firstFooter: this.headerFooter.firstFooter,
        evenHeader: this.headerFooter.evenHeader,
        evenFooter: this.headerFooter.evenFooter,
        differentFirst: this.headerFooter.differentFirst,
        differentOddEven: this.headerFooter.differentOddEven,
      },
      protection: this.protection
        ? {
            password: this.protection.password || undefined,
            allowSelectLockedCells: this.protection.options.selectLockedCells,
            allowSelectUnlockedCells: this.protection.options.selectUnlockedCells,
            allowFormatCells: this.protection.options.formatCells,
            allowFormatColumns: this.protection.options.formatColumns,
            allowFormatRows: this.protection.options.formatRows,
            allowInsertColumns: this.protection.options.insertColumns,
            allowInsertRows: this.protection.options.insertRows,
            allowInsertHyperlinks: this.protection.options.insertHyperlinks,
            allowDeleteColumns: this.protection.options.deleteColumns,
            allowDeleteRows: this.protection.options.deleteRows,
            allowSort: this.protection.options.sort,
            allowAutoFilter: this.protection.options.autoFilter,
            allowPivotTables: this.protection.options.pivotTables,
            allowEditObjects: this.protection.options.editObjects,
            allowEditScenarios: this.protection.options.editScenarios,
          }
        : false,
      outlineSummaryBelow: this.properties.outlineSummaryBelow,
    };
  }

  /** Range validations plus per-cell validations, identical neighbours coalesced into one range. */
  private collectValidations(): ExcelValidation[] {
    const convert = (range: string, v: ExcelModelDataValidation): ExcelValidation | null => {
      if (v.type === 'any' || v.type === 'custom') {
        return invalid(`data validation type "${v.type}" on ${this.name}!${range} is not written by the engine`);
      }
      const formulae = v.formulae ?? [];
      const base: ExcelValidation = {
        range, type: v.type, allowBlank: v.allowBlank, operator: v.operator,
        showDropDown: v.showDropDown, errorTitle: v.errorTitle, error: v.error,
        promptTitle: v.promptTitle, prompt: v.prompt, errorStyle: v.errorStyle,
      };
      if (v.type === 'list') {
        if (!formulae.length) return invalid(`list validation on ${this.name}!${range} has no formula`);
        base.sourceRange = String(formulae[0]);
      } else {
        // A reopened workbook carries its bounds as formula text (the serial or number the writer
        // wrote, or DATE(y,m,d) from another program): read them back as numbers, never as text the
        // writer would refuse as a non-finite bound.
        const bound = (f: string | number | Date | undefined): number | Date | undefined => {
          if (f === undefined || f instanceof Date || typeof f === 'number') return f;
          const text = f.trim();
          const date = /^DATE\((\d{4}),(\d{1,2}),(\d{1,2})\)$/i.exec(text);
          if (date) return new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])));
          const n = Number(text);
          return text !== '' && Number.isFinite(n) ? n : (f as unknown as number);
        };
        base.min = bound(formulae[0]);
        base.max = bound(formulae[1]);
        base.operator = v.operator ?? 'between';
      }
      return base;
    };
    const out: ExcelValidation[] = [];
    for (const [range, validation] of Object.entries(this.dataValidations.model)) {
      const v = convert(range, validation);
      if (v) out.push(v);
    }
    // A reopened sheet carries each range validation on the sheet list and on the cells it covers;
    // a per-cell group already covered by an identical range validation is not written twice.
    const covered = (col: number, from: number, to: number, v: ExcelValidation): boolean => {
      const rest: Partial<ExcelValidation> = { ...v };
      delete rest.range;
      return out.some((o) => {
        const { range: oRange, ...oRest } = o;
        if (JSON.stringify(oRest) !== JSON.stringify(rest)) return false;
        try {
          const r = parseRange(oRange.split(' ')[0] as string);
          return col >= r.from.col && col <= r.to.col && from >= r.from.row && to <= r.to.row;
        } catch { return false; }
      });
    };
    // Per-cell validations: group identical ones in a column over consecutive rows.
    const perCell = new Map<string, { col: number; from: number; to: number; validation: ExcelModelDataValidation }>();
    const flush = (key: string): void => {
      const g = perCell.get(key);
      if (!g) return;
      const range = g.from === g.to ? cellRef(g.from, g.col) : `${cellRef(g.from, g.col)}:${cellRef(g.to, g.col)}`;
      const v = convert(range, g.validation);
      if (v && !covered(g.col, g.from, g.to, v)) out.push(v);
      perCell.delete(key);
    };
    for (let n = 1; n <= this.rowCount; n++) {
      const row = this.rows.get(n);
      if (!row) continue;
      for (let c = 1; c <= row.maxCol(); c++) {
        const dv = row.cellAt(c)?.dataValidation;
        if (!dv) continue;
        const key = `${c}:${JSON.stringify(dv)}`;
        const g = perCell.get(key);
        if (g && g.to === n - 1) g.to = n;
        else { flush(key); perCell.set(key, { col: c, from: n, to: n, validation: dv }); }
      }
    }
    for (const key of [...perCell.keys()]) flush(key);
    return out;
  }
}

export class ExcelWorkbookModel {
  creator?: string;
  lastModifiedBy?: string;
  title?: string;
  subject?: string;
  keywords?: string;
  category?: string;
  description?: string;
  company?: string;
  created?: Date;
  modified?: Date;
  views: { x?: number; y?: number; width?: number; height?: number; firstSheet?: number; activeTab?: number; visibility?: string }[] = [];
  private sheets: ExcelWorksheetModel[] = [];

  addWorksheet(name: string, options: ExcelModelWorksheetOptions = {}): ExcelWorksheetModel {
    checkSheetName(name);
    if (this.sheets.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      invalid(`duplicate sheet name "${name}"`);
    }
    const ws = new ExcelWorksheetModel(name, options);
    this.sheets.push(ws);
    return ws;
  }
  getWorksheet(nameOrId: string | number): ExcelWorksheetModel | undefined {
    return typeof nameOrId === 'number' ? this.sheets[nameOrId - 1] : this.sheets.find((s) => s.name === nameOrId);
  }
  get worksheets(): ExcelWorksheetModel[] { return [...this.sheets]; }
  removeWorksheet(nameOrId: string | number): void {
    const ws = this.getWorksheet(nameOrId);
    if (ws) this.sheets = this.sheets.filter((s) => s !== ws);
  }
  /** Serialises through the one writer. No sheet or structure protection is added beyond what a
   *  surface asked for with `protect()`: the model keeps the behaviour the surfaces were built on. */
  toBuffer(): Buffer {
    if (!this.sheets.length) invalid('a workbook needs at least one sheet');
    return writeExcelWorkbook({
      sheets: this.sheets.map((s) => s.toSheetInput()),
      creator: this.creator,
      lastModifiedBy: this.lastModifiedBy,
      title: this.title,
      subject: this.subject,
      keywords: this.keywords,
      category: this.category,
      description: this.description,
      company: this.company,
      created: this.created,
      modified: this.modified,
      protection: { structure: false, sheets: false },
      activeSheet: this.views[0]?.activeTab,
    });
  }
  /** Parses through the one reader, formula cells reported with their cached value, never evaluated.
   *  Production surfaces never call this in the API process: the isolated reader extracts the workbook
   *  and the model is built from that extraction with `fromRead` (item 6, complete isolation). */
  static fromBuffer(buf: Buffer, options: ExcelReadOptions = {}): ExcelWorkbookModel {
    return ExcelWorkbookModel.fromRead(readExcelWorkbook(buf, { ...options, reportFormulas: options.reportFormulas ?? true }));
  }
  /** Loads a workbook into this instance, replacing its sheets and properties (the test helper's load). */
  loadFromBuffer(buf: Buffer, options: ExcelReadOptions = {}): this {
    const loaded = ExcelWorkbookModel.fromBuffer(buf, options);
    this.creator = loaded.creator;
    this.lastModifiedBy = loaded.lastModifiedBy;
    this.title = loaded.title;
    this.subject = loaded.subject;
    this.keywords = loaded.keywords;
    this.category = loaded.category;
    this.description = loaded.description;
    this.company = loaded.company;
    this.created = loaded.created;
    this.modified = loaded.modified;
    this.views = loaded.views;
    this.sheets = loaded.sheets;
    return this;
  }
  /** Builds the model from an already-extracted workbook (the isolated reader's output): no parsing here. */
  static fromRead(read: ExcelReadWorkbook): ExcelWorkbookModel {
    const wb = new ExcelWorkbookModel();
    wb.creator = read.properties.creator;
    wb.lastModifiedBy = read.properties.lastModifiedBy;
    wb.title = read.properties.title;
    if (read.properties.created) wb.created = new Date(read.properties.created);
    if (read.properties.modified) wb.modified = new Date(read.properties.modified);
    for (const sheet of read.sheets) {
      const ws = wb.addWorksheet(sheet.name, { state: sheet.state });
      if (sheet.tabColor) ws.properties.tabColor = { argb: sheet.tabColor };
      const view: ExcelModelSheetView = {};
      if (sheet.freeze && (sheet.freeze.x || sheet.freeze.y)) {
        view.state = 'frozen'; view.xSplit = sheet.freeze.x; view.ySplit = sheet.freeze.y;
      }
      if (sheet.rightToLeft) view.rightToLeft = true;
      if (Object.keys(view).length) ws.views = [view];
      if (sheet.autoFilter) ws.autoFilter = sheet.autoFilter;
      ws.setMergedRanges(sheet.merges);
      if (sheet.protected) ws.setSheetProtection({ password: '', options: sheet.protectionOptions ?? {} });
      if (sheet.print) {
        ws.pageSetup = {
          orientation: sheet.print.orientation as ExcelModelPageSetup['orientation'],
          paperSize: sheet.print.paperSize,
          fitToPage: sheet.print.fitToWidth !== undefined || sheet.print.fitToHeight !== undefined ? true : undefined,
          fitToWidth: sheet.print.fitToWidth,
          fitToHeight: sheet.print.fitToHeight,
          printTitlesRow: sheet.print.printTitlesRows,
          printTitlesColumn: sheet.print.printTitlesCols,
        };
      }
      if (sheet.headerFooter) ws.headerFooter = { ...sheet.headerFooter };
      sheet.columns?.forEach((col, i) => {
        if (!col) return;
        const column = ws.getColumn(i + 1);
        if (col.width !== undefined) column.width = col.width;
        if (col.hidden) column.hidden = true;
        if (col.style) column.style = toModelStyle(col.style);
      });
      for (const [rowNo, cells] of sheet.rows) {
        const row = ws.getRow(rowNo);
        const height = sheet.rowHeights?.get(rowNo);
        if (height !== undefined) row.height = height;
        for (const [letter, readCell] of cells) {
          const cell = row.getCell(colIndex(letter));
          if (readCell.formula) {
            cell.value = readCell.sharedFormula
              ? { sharedFormula: readCell.sharedFormula, result: readCell.value }
              : { formula: readCell.formulaText ?? '', result: readCell.value };
          } else if (readCell.error) {
            cell.value = { error: String(readCell.value ?? '#VALUE!') };
          } else if (readCell.richText && readCell.richText.some((r) => r.font)) {
            cell.value = { richText: readCell.richText.map((r) => ({ text: r.text, font: toModelFont(r.font) })) };
          } else if (readCell.hyperlink && typeof readCell.value === 'string') {
            cell.value = { text: readCell.value, hyperlink: readCell.hyperlink };
          } else {
            cell.value = readCell.value;
          }
          if (readCell.style) cell.style = toModelStyle(readCell.style) as ExcelModelStyle;
          if (readCell.numFmt) cell.numFmt = readCell.numFmt;
          if (readCell.locked !== undefined) cell.protection = { ...(cell.protection ?? {}), locked: readCell.locked };
        }
      }
      for (const v of sheet.validations) {
        if (!v.range) continue;
        const validation: ExcelModelDataValidation = {
          type: v.type as ExcelModelDataValidation['type'],
          allowBlank: v.allowBlank,
          operator: v.operator as ExcelModelDataValidation['operator'],
          formulae: [v.formula1, v.formula2].filter((f): f is string => f !== undefined),
          showErrorMessage: v.showErrorMessage,
          errorStyle: v.errorStyle as ExcelModelDataValidation['errorStyle'],
          errorTitle: v.errorTitle,
          error: v.error,
          promptTitle: v.promptTitle,
          prompt: v.prompt,
        };
        ws.dataValidations.add(v.range, validation);
        // The cells the range covers carry the validation too, so a reopened template cell reads
        // its own drop-down; only cells that already exist are annotated, never new rows or cells.
        try {
          const { from, to } = parseRange(v.range.split(' ')[0] as string);
          for (let n = from.row; n <= Math.min(to.row, ws.rowCount); n++) {
            const row = ws.peekRow(n);
            if (!row) continue;
            for (let c = from.col; c <= to.col; c++) {
              const cell = row.peekCell(c);
              if (cell && !cell.dataValidation) cell.dataValidation = validation;
            }
          }
        } catch { /* a range the model cannot parse stays on the sheet list only */ }
      }
      // Row heights and styled-but-empty rows survive a reopen too.
      sheet.rowHeights?.forEach((height, rowNo) => { ws.getRow(rowNo).height = height; });
    }
    return wb;
  }
}

/* ------------------------------------------------------------------ streaming writer */

/**
 * The streaming face of the one engine, for the large Master export: each committed row is serialised
 * to its sheet's temporary part at once (inline strings, styles registered as they appear) and freed;
 * `commit()` on the workbook assembles the package with the same part builders as the buffered
 * writer and writes the file. Rows must be committed in increasing order per sheet.
 */
export class ExcelStreamWorkbookModel {
  creator?: string;
  lastModifiedBy?: string;
  title?: string;
  created?: Date;
  modified?: Date;
  private sheets: { ws: ExcelWorksheetModel; partPath: string; maxRow: number; maxCol: number; committed: boolean; hyperlinks: PreparedSheet['hyperlinks'] }[] = [];
  private styles = new StyleBook();
  private shared = new SharedStrings();
  private dir: string | null = null;

  constructor(private readonly filename: string) {}

  addWorksheet(name: string, options: ExcelModelWorksheetOptions = {}): ExcelWorksheetModel {
    checkSheetName(name);
    if (this.sheets.some((s) => s.ws.name.toLowerCase() === name.toLowerCase())) {
      invalid(`duplicate sheet name "${name}"`);
    }
    // Beside the target file: same filesystem, and the export directory is the writable one.
    this.dir ??= mkdtempSync(join(dirname(this.filename), '.excel-stream-'));
    const partPath = join(this.dir, `sheet${this.sheets.length + 1}.rows.xml`);
    writeFileSync(partPath, '');
    const ws = new ExcelWorksheetModel(name, options);
    const entry = { ws, partPath, maxRow: 0, maxCol: 0, committed: false, hyperlinks: [] as PreparedSheet['hyperlinks'] };
    ws.streamRow = (row) => {
      if (entry.committed) invalid(`sheet "${name}" is already committed`);
      if (row.number <= entry.maxRow) invalid(`rows of sheet "${name}" must be committed in order`);
      entry.maxRow = row.number;
      entry.maxCol = Math.max(entry.maxCol, row.maxCol());
      const cells: string[] = [];
      for (let c = 1; c <= row.maxCol(); c++) {
        const cell = row.cellAt(c);
        if (!cell) continue;
        const v = cell.value;
        if (v && typeof v === 'object' && !(v instanceof Date) && 'hyperlink' in v) {
          const link = v.hyperlink;
          if (link.startsWith('#')) entry.hyperlinks.push({ ref: cell.address, location: link.slice(1), tooltip: v.tooltip });
          else if (/^(https?|mailto|tel):/i.test(link)) entry.hyperlinks.push({ ref: cell.address, target: link, tooltip: v.tooltip });
          else invalid(`hyperlink "${link}" is not an allowed link`);
        }
        cells.push(cellXml(cell.toInput(row.style), row.number, c, this.styles, this.shared, true));
      }
      const styleId = row.font || row.fill || row.border || row.alignment || row.protection
        ? this.styles.xfId(fromModelStyle(row.style))
        : 0;
      const attrs = ` r="${row.number}"${row.height ? ` ht="${row.height}" customHeight="1"` : ''}` +
        `${row.hidden ? ' hidden="1"' : ''}${styleId ? ` s="${styleId}" customFormat="1"` : ''}`;
      const body = cells.join('');
      if (body || row.height || row.hidden) appendFileSync(partPath, `<row${attrs}>${body}</row>`);
    };
    ws.onCommit = async () => { entry.committed = true; };
    this.sheets.push(entry);
    return ws;
  }

  get worksheets(): ExcelWorksheetModel[] { return this.sheets.map((s) => s.ws); }

  async commit(): Promise<void> {
    if (!this.sheets.length) invalid('a workbook needs at least one sheet');
    try {
      const sheetParts = this.sheets.map((entry) => {
        const input = entry.ws.toSheetInput();
        // The buffered sheet builder writes the frame; the streamed rows replace its empty sheetData.
        const frame = sheetXml(
          { sheet: { ...input, rows: [] }, rows: [], hyperlinks: entry.hyperlinks, maxRow: entry.maxRow, maxCol: entry.maxCol },
          this.styles, this.shared, true, false, undefined, '',
        );
        const rowsXml = readFileSync(entry.partPath, 'utf8');
        return frame.replace('<sheetData></sheetData>', `<sheetData>${rowsXml}</sheetData>`);
      });
      const buffer = assembleWorkbookPackage({
        sheetNames: this.sheets.map((s) => ({ name: s.ws.name, state: s.ws.state })),
        sheetParts,
        stylesXml: this.styles.xml(),
        sharedStringsXml: null,
        creator: this.creator,
        lastModifiedBy: this.lastModifiedBy,
        title: this.title,
        created: this.created,
        modified: this.modified,
        definedNames: [],
        sheetHyperlinks: this.sheets.map((s) => s.hyperlinks),
        identity: undefined,
        structureProtected: false,
        activeSheet: 0,
      });
      writeFileSync(this.filename, buffer);
    } finally {
      if (this.dir) rmSync(this.dir, { recursive: true, force: true });
      this.dir = null;
    }
  }
}
