import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/**
 * The one internal Excel engine (Ahmed's radical solution, 2026-12-16).
 *
 * The system generates its own .xlsx templates and reads values back; no
 * external Excel library is involved. The writer emits a complete OOXML
 * workbook (hidden identity sheets, cell locking, sheet/workbook
 * protection, data-validation lists, Arabic RTL, styles, number/date
 * formats, merges, filters, freeze panes and print setup). The reader
 * returns values only: formulas are never evaluated, macros and external
 * links are refused, and anything it does not understand is rejected
 * rather than guessed.
 */

export type XlsxValue = string | number | boolean | Date | null;

export interface XlsxCellStyle {
  bold?: boolean;
  italic?: boolean;
  fontSize?: number;
  fontColor?: string;
  fillColor?: string;
  alignment?: 'left' | 'center' | 'right';
  verticalAlignment?: 'top' | 'center' | 'bottom';
  wrapText?: boolean;
  numberFormat?: string;
  border?: boolean;
  /** Locked cells cannot be edited while sheet protection is on. Default true. */
  locked?: boolean;
}

export interface XlsxCell {
  value: XlsxValue;
  style?: XlsxCellStyle;
  /** A formula is written only by the system itself; the reader never evaluates it. */
  formula?: string;
}

export interface XlsxValidation {
  /** e.g. "B2:B100" */
  range: string;
  /** Allowed values (dropdown list). */
  list: string[];
  allowBlank?: boolean;
  errorTitle?: string;
  error?: string;
  promptTitle?: string;
  prompt?: string;
}

export interface XlsxSheet {
  name: string;
  /** Rows of cells; a bare value is shorthand for { value }. */
  rows: (XlsxCell | XlsxValue)[][];
  state?: 'visible' | 'hidden' | 'veryHidden';
  rtl?: boolean;
  columnWidths?: number[];
  rowHeights?: (number | undefined)[];
  merges?: string[];
  validations?: XlsxValidation[];
  freezeRows?: number;
  freezeColumns?: number;
  autoFilter?: string;
  /** Protect the sheet (locked cells stay locked). */
  protect?: boolean;
  printTitleRows?: string;
  landscape?: boolean;
  fitToWidth?: boolean;
}

export interface XlsxWorkbook {
  sheets: XlsxSheet[];
  /** Protect workbook structure (sheet names/order/state). */
  protectStructure?: boolean;
  creator?: string;
}

export interface ReadCell {
  value: string | number | boolean | null;
  /** The cell held a formula; value is the cached result, never evaluated here. */
  formula: boolean;
}

export interface ReadSheet {
  name: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  /** rows[rowNumber][columnLetter] */
  rows: Map<number, Map<string, ReadCell>>;
}

export class XlsxEngineError extends Error {}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const decodeXml = (s: string): string =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_m, g: string) => {
    switch (g) {
      case 'lt': return '<';
      case 'gt': return '>';
      case 'amp': return '&';
      case 'quot': return '"';
      case 'apos': return "'";
      default:
        return g.startsWith('#x')
          ? String.fromCodePoint(Number.parseInt(g.slice(2), 16))
          : String.fromCodePoint(Number.parseInt(g.slice(1), 10));
    }
  });

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1] as string) : undefined;
};

export const columnLetter = (index: number): string => {
  let s = '';
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

export const columnIndex = (letters: string): number =>
  [...letters.toUpperCase()].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);

/** Excel serial for a Date (1899-12-30 epoch, matching Excel incl. its 1900 leap bug for dates after 1900-02-28). */
const dateToSerial = (d: Date): number => (d.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
const serialToIsoDate = (serial: number): string =>
  new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000).toISOString().slice(0, 10);

/* ------------------------------- writer ------------------------------- */

interface StyleTable {
  fonts: string[];
  fills: string[];
  borders: string[];
  numFmts: { id: number; code: string }[];
  cellXfs: string[];
  indexOf(style: XlsxCellStyle | undefined, isDate: boolean): number;
}

function buildStyleTable(): StyleTable {
  const fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const numFmts: { id: number; code: string }[] = [];
  const cellXfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const seen = new Map<string, number>();

  const push = (list: string[], xml: string): number => {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  };

  return {
    fonts, fills, borders, numFmts, cellXfs,
    indexOf(style, isDate) {
      const s = style ?? {};
      const key = JSON.stringify([s, isDate]);
      const hit = seen.get(key);
      if (hit !== undefined) return hit;

      const font =
        `<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}` +
        `<sz val="${s.fontSize ?? 11}"/>` +
        (s.fontColor ? `<color rgb="FF${s.fontColor.replace('#', '')}"/>` : '') +
        '<name val="Calibri"/></font>';
      const fontId = push(fonts, font);

      const fillId = s.fillColor
        ? push(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fillColor.replace('#', '')}"/><bgColor rgb="FF${s.fillColor.replace('#', '')}"/></patternFill></fill>`)
        : 0;

      const thin = '<left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom>';
      const borderId = s.border ? push(borders, `<border>${thin}<diagonal/></border>`) : 0;

      let numFmtId = 0;
      const code = s.numberFormat ?? (isDate ? 'yyyy-mm-dd' : undefined);
      if (code) {
        let f = numFmts.find((n) => n.code === code);
        if (!f) {
          f = { id: 164 + numFmts.length, code };
          numFmts.push(f);
        }
        numFmtId = f.id;
      }

      const align =
        s.alignment || s.verticalAlignment || s.wrapText
          ? `<alignment${s.alignment ? ` horizontal="${s.alignment}"` : ''}${s.verticalAlignment ? ` vertical="${s.verticalAlignment}"` : ''}${s.wrapText ? ' wrapText="1"' : ''}/>`
          : '';
      const protection = s.locked === false ? '<protection locked="0"/>' : '';
      const xf =
        `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
        `${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}` +
        `${borderId ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1"' : ''}${protection ? ' applyProtection="1"' : ''}>` +
        `${align}${protection}</xf>`;
      const idx = push(cellXfs, xf);
      seen.set(key, idx);
      return idx;
    },
  };
}

function sheetXml(sheet: XlsxSheet, styles: StyleTable): string {
  const parts: string[] = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'];
  parts.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');

  const freezeCols = sheet.freezeColumns ?? 0;
  const freezeRows = sheet.freezeRows ?? 0;
  parts.push(
    `<sheetViews><sheetView workbookViewId="0"${sheet.rtl ? ' rightToLeft="1"' : ''}>` +
      (freezeCols || freezeRows
        ? `<pane${freezeCols ? ` xSplit="${freezeCols}"` : ''}${freezeRows ? ` ySplit="${freezeRows}"` : ''} topLeftCell="${columnLetter(freezeCols + 1)}${freezeRows + 1}" activePane="${freezeCols && freezeRows ? 'bottomRight' : freezeRows ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
        : '') +
      '</sheetView></sheetViews>',
  );
  parts.push('<sheetFormatPr defaultRowHeight="15"/>');

  if (sheet.columnWidths?.length) {
    parts.push('<cols>');
    sheet.columnWidths.forEach((w, i) => {
      if (w) parts.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
    });
    parts.push('</cols>');
  }

  parts.push('<sheetData>');
  sheet.rows.forEach((row, r) => {
    const height = sheet.rowHeights?.[r];
    parts.push(`<row r="${r + 1}"${height ? ` ht="${height}" customHeight="1"` : ''}>`);
    row.forEach((raw, c) => {
      const cell: XlsxCell = raw !== null && typeof raw === 'object' && !(raw instanceof Date) ? (raw as XlsxCell) : { value: raw as XlsxValue };
      const ref = `${columnLetter(c + 1)}${r + 1}`;
      const isDate = cell.value instanceof Date;
      const styleIdx = styles.indexOf(cell.style, isDate);
      const sAttr = styleIdx ? ` s="${styleIdx}"` : '';
      if (cell.formula) {
        const cached = typeof cell.value === 'number' ? `<v>${cell.value}</v>` : '';
        parts.push(`<c r="${ref}"${sAttr}><f>${esc(cell.formula.replace(/^=/, ''))}</f>${cached}</c>`);
      } else if (cell.value === null || cell.value === undefined || cell.value === '') {
        if (styleIdx) parts.push(`<c r="${ref}"${sAttr}/>`);
      } else if (typeof cell.value === 'boolean') {
        parts.push(`<c r="${ref}"${sAttr} t="b"><v>${cell.value ? 1 : 0}</v></c>`);
      } else if (isDate) {
        parts.push(`<c r="${ref}"${sAttr}><v>${dateToSerial(cell.value as Date)}</v></c>`);
      } else if (typeof cell.value === 'number') {
        if (!Number.isFinite(cell.value)) throw new XlsxEngineError(`non-finite number at ${ref}`);
        parts.push(`<c r="${ref}"${sAttr}><v>${cell.value}</v></c>`);
      } else {
        parts.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(String(cell.value))}</t></is></c>`);
      }
    });
    parts.push('</row>');
  });
  parts.push('</sheetData>');

  if (sheet.protect) {
    parts.push('<sheetProtection sheet="1" objects="1" scenarios="1"/>');
  }
  if (sheet.autoFilter) parts.push(`<autoFilter ref="${esc(sheet.autoFilter)}"/>`);
  if (sheet.merges?.length) {
    parts.push(`<mergeCells count="${sheet.merges.length}">`);
    for (const m of sheet.merges) parts.push(`<mergeCell ref="${esc(m)}"/>`);
    parts.push('</mergeCells>');
  }
  if (sheet.validations?.length) {
    parts.push(`<dataValidations count="${sheet.validations.length}">`);
    for (const v of sheet.validations) {
      const list = `"${v.list.map((x) => x.replace(/"/g, '""')).join(',')}"`;
      if (list.length > 255) throw new XlsxEngineError(`validation list too long for ${v.range}; use a hidden lookup sheet`);
      parts.push(
        `<dataValidation type="list" allowBlank="${v.allowBlank === false ? 0 : 1}" showDropDown="0" showErrorMessage="1"` +
          `${v.errorTitle ? ` errorTitle="${esc(v.errorTitle)}"` : ''}${v.error ? ` error="${esc(v.error)}"` : ''}` +
          `${v.promptTitle ? ` promptTitle="${esc(v.promptTitle)}"` : ''}${v.prompt ? ` prompt="${esc(v.prompt)}"` : ''}` +
          ` sqref="${esc(v.range)}"><formula1>${esc(list)}</formula1></dataValidation>`,
      );
    }
    parts.push('</dataValidations>');
  }
  if (sheet.landscape || sheet.fitToWidth) {
    parts.push(`<pageSetup orientation="${sheet.landscape ? 'landscape' : 'portrait'}"${sheet.fitToWidth ? ' fitToWidth="1" fitToHeight="0"' : ''}/>`);
    if (sheet.fitToWidth) parts.push('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  }
  parts.push('</worksheet>');
  return parts.join('');
}

function stylesXml(styles: StyleTable): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (styles.numFmts.length
      ? `<numFmts count="${styles.numFmts.length}">${styles.numFmts.map((f) => `<numFmt numFmtId="${f.id}" formatCode="${esc(f.code)}"/>`).join('')}</numFmts>`
      : '') +
    `<fonts count="${styles.fonts.length}">${styles.fonts.join('')}</fonts>` +
    `<fills count="${styles.fills.length}">${styles.fills.join('')}</fills>` +
    `<borders count="${styles.borders.length}">${styles.borders.join('')}</borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${styles.cellXfs.length}">${styles.cellXfs.join('')}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  );
}

export function writeXlsx(workbook: XlsxWorkbook): Buffer {
  if (!workbook.sheets.length) throw new XlsxEngineError('workbook has no sheets');
  const names = new Set<string>();
  for (const s of workbook.sheets) {
    if (!s.name || s.name.length > 31 || /[\\/?*[\]:]/.test(s.name)) throw new XlsxEngineError(`invalid sheet name: ${s.name}`);
    const key = s.name.toLowerCase();
    if (names.has(key)) throw new XlsxEngineError(`duplicate sheet name: ${s.name}`);
    names.add(key);
  }
  if (workbook.sheets.every((s) => s.state && s.state !== 'visible')) {
    throw new XlsxEngineError('at least one sheet must be visible');
  }

  const styles = buildStyleTable();
  const sheetParts = workbook.sheets.map((s) => sheetXml(s, styles));

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    workbook.sheets.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>';

  const definedNames = workbook.sheets
    .map((s, i) => (s.printTitleRows ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${esc(s.name.replace(/'/g, "''"))}'!${esc(s.printTitleRows)}</definedName>` : ''))
    .join('');

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    (workbook.protectStructure ? '<workbookProtection lockStructure="1"/>' : '') +
    '<bookViews><workbookView/></bookViews><sheets>' +
    workbook.sheets
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state && s.state !== 'visible' ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`)
      .join('') +
    '</sheets>' +
    (definedNames ? `<definedNames>${definedNames}</definedNames>` : '') +
    '<calcPr fullCalcOnLoad="1"/></workbook>';

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    workbook.sheets
      .map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('') +
    `<Relationship Id="rId${workbook.sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';

  const now = new Date().toISOString();
  const core =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:creator>${esc(workbook.creator ?? 'System')}</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
    'xl/styles.xml': strToU8(stylesXml(styles)),
    'docProps/core.xml': strToU8(core),
  };
  sheetParts.forEach((xml, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(xml);
  });
  return Buffer.from(zipSync(files, { level: 6 }));
}

/* ------------------------------- reader ------------------------------- */

const FORBIDDEN_PARTS = [/vbaProject/i, /externalLinks/i, /embeddings/i, /activeX/i, /connections\.xml/i];
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function isDateFormatCode(code: string): boolean {
  const s = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  return /[dmy]/i.test(s) && !/^[#0.,% ]*$/.test(s);
}

function richText(xml: string): string {
  const noPh = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(noPh))) out += decodeXml(m[1] ?? '');
  return out;
}

export interface ReadOptions {
  maxSheets?: number;
  maxRowsPerSheet?: number;
  maxColumns?: number;
  maxCellLength?: number;
}

export function readXlsx(data: Buffer | Uint8Array, options: ReadOptions = {}): ReadSheet[] {
  const maxSheets = options.maxSheets ?? 64;
  const maxRows = options.maxRowsPerSheet ?? 200000;
  const maxCols = options.maxColumns ?? 1024;
  const maxCell = options.maxCellLength ?? 100000;

  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(new Uint8Array(data));
  } catch {
    throw new XlsxEngineError('not a valid xlsx package');
  }
  for (const name of Object.keys(parts)) {
    if (FORBIDDEN_PARTS.some((re) => re.test(name))) throw new XlsxEngineError(`forbidden part in workbook: ${name}`);
    if (name.includes('..')) throw new XlsxEngineError(`unsafe part name: ${name}`);
  }

  const text = (name: string): string | undefined => (parts[name] ? strFromU8(parts[name] as Uint8Array) : undefined);
  const workbookXml = text('xl/workbook.xml');
  if (!workbookXml) throw new XlsxEngineError('missing xl/workbook.xml');
  if (/<!DOCTYPE|<!ENTITY/i.test(workbookXml)) throw new XlsxEngineError('DOCTYPE/ENTITY refused');

  const relsXml = text('xl/_rels/workbook.xml.rels') ?? '';
  const relTargets = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    const mode = attr(m[0], 'TargetMode');
    if (mode === 'External') throw new XlsxEngineError('external relationship refused');
    if (id && target) relTargets.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }

  const shared: string[] = [];
  const sharedXml = text('xl/sharedStrings.xml');
  if (sharedXml) {
    for (const m of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(richText(m[1] as string));
  }

  const dateStyles = new Set<number>();
  const stylesXmlText = text('xl/styles.xml');
  if (stylesXmlText) {
    const custom = new Map<number, string>();
    for (const m of stylesXmlText.matchAll(/<numFmt\b[^>]*>/g)) {
      const id = Number(attr(m[0], 'numFmtId'));
      const code = attr(m[0], 'formatCode');
      if (id && code) custom.set(id, code);
    }
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXmlText)?.[1] ?? '';
    [...xfs.matchAll(/<xf\b[^>]*>/g)].forEach((m, i) => {
      const fmt = Number(attr(m[0], 'numFmtId') ?? 0);
      if (BUILTIN_DATE_FORMATS.has(fmt) || (custom.has(fmt) && isDateFormatCode(custom.get(fmt) as string))) dateStyles.add(i);
    });
  }

  const sheets: ReadSheet[] = [];
  for (const m of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    if (sheets.length >= maxSheets) throw new XlsxEngineError('too many sheets');
    const name = attr(m[0], 'name') ?? '';
    const state = (attr(m[0], 'state') as ReadSheet['state'] | undefined) ?? 'visible';
    const rid = attr(m[0], 'r:id');
    const target = rid ? relTargets.get(rid) : undefined;
    const partName = target ? (target.startsWith('worksheets/') ? `xl/${target}` : target) : undefined;
    const xml = partName ? text(partName) : undefined;
    if (!xml) throw new XlsxEngineError(`missing sheet part for ${name}`);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new XlsxEngineError('DOCTYPE/ENTITY refused');

    const rows = new Map<number, Map<string, ReadCell>>();
    for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const rowNum = Number(attr(`<row${rowMatch[1]}>`, 'r') ?? rows.size + 1);
      if (rowNum > maxRows) throw new XlsxEngineError('too many rows');
      const cells = new Map<string, ReadCell>();
      for (const cm of (rowMatch[2] as string).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const tag = `<c${cm[1]}>`;
        const ref = attr(tag, 'r') ?? '';
        const col = /^[A-Z]+/.exec(ref)?.[0] ?? '';
        if (!col || columnIndex(col) > maxCols) throw new XlsxEngineError(`column out of bounds: ${ref}`);
        const type = attr(tag, 't');
        const styleIdx = Number(attr(tag, 's') ?? -1);
        const inner = cm[2] ?? '';
        const formula = /<f\b/.test(inner);
        const vRaw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let value: ReadCell['value'] = null;
        if (type === 'inlineStr') {
          value = richText(inner);
        } else if (type === 's') {
          value = shared[Number(vRaw)] ?? null;
          if (value === null && vRaw !== undefined) throw new XlsxEngineError(`shared string out of range at ${ref}`);
        } else if (type === 'str' || type === 'e') {
          value = vRaw !== undefined ? decodeXml(vRaw) : null;
        } else if (type === 'b') {
          value = vRaw === '1' || vRaw === 'true';
        } else if (vRaw !== undefined) {
          const n = Number(vRaw);
          if (!Number.isFinite(n)) throw new XlsxEngineError(`bad number at ${ref}`);
          value = dateStyles.has(styleIdx) ? serialToIsoDate(n) : n;
        }
        if (typeof value === 'string' && value.length > maxCell) throw new XlsxEngineError(`cell too long at ${ref}`);
        if (value !== null || formula) cells.set(col, { value, formula });
      }
      if (cells.size) rows.set(rowNum, cells);
    }
    sheets.push({ name, state, rows });
  }
  if (!sheets.length) throw new XlsxEngineError('workbook has no sheets');
  return sheets;
}

/** Convenience: one sheet as a plain 2D array of values (row 1 first). */
export function sheetValues(sheet: ReadSheet): (string | number | boolean | null)[][] {
  const maxRow = Math.max(0, ...sheet.rows.keys());
  let maxCol = 0;
  for (const cells of sheet.rows.values()) for (const col of cells.keys()) maxCol = Math.max(maxCol, columnIndex(col));
  const out: (string | number | boolean | null)[][] = [];
  for (let r = 1; r <= maxRow; r++) {
    const row: (string | number | boolean | null)[] = [];
    for (let c = 1; c <= maxCol; c++) row.push(sheet.rows.get(r)?.get(columnLetter(c))?.value ?? null);
    out.push(row);
  }
  return out;
}
