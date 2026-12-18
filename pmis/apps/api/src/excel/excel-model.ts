// Workbook model split out of excel-engine.ts (SKILLS-FIX-20261218-26).
// It is not a second engine: writing serialises through writeExcelWorkbook and
// reading parses through readExcelWorkbook, exactly as before the split.
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  colIndex, colLetter, readExcelWorkbook, writeExcelWorkbook,
  type ExcelAlignment, type ExcelBorderSide, type ExcelCellInput, type ExcelFill,
  type ExcelFont, type ExcelPrintSetup, type ExcelReadOptions, type ExcelReadWorkbook,
  type ExcelRowInput, type ExcelSheet, type ExcelStyle, type ExcelValidation,
} from './excel-engine';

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
