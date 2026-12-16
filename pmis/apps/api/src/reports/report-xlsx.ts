import ExcelJS from 'exceljs';
import { COLOUR_CSS, WIDTH_CHARS } from './report-layout';
import type { ReportRun } from './reports.service';

/** Cells that start with = + - @ are written as text so a spreadsheet never runs them as a formula. */
function safe(v: unknown): string | number {
  if (typeof v === 'number') return v;
  const t = v == null ? '' : String(v);
  return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
}

/** The report run as a workbook: "Rows" (all columns) and "Groups" (count and sums per group with the total). Same content as the PDF. */
export async function reportXlsx(run: ReportRun): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const rows = wb.addWorksheet('Rows');
  rows.addRow(run.columns.map((c) => `${c.label_en} / ${c.label_ar}`)).font = { bold: true };
  run.columns.forEach((c, i) => { if (c.width) rows.getColumn(i + 1).width = WIDTH_CHARS[c.width]; });
  const colIndex = new Map(run.columns.map((c, i) => [c.code, i + 1]));
  for (const r of run.rows) rows.addRow(run.columns.map((c) => safe(c.kind === 'number' ? Number(r[c.code]) || 0 : r[c.code])));
  for (const k of run.cell_colours ?? []) {
    const col = colIndex.get(k.column);
    if (col) rows.getRow(k.row + 2).getCell(col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${COLOUR_CSS[k.colour].slice(1).toUpperCase()}` } };
  }
  const num = run.columns.filter((c) => c.kind === 'number');
  const groups = wb.addWorksheet('Groups');
  groups.addRow(['Group / المجموعة', 'Count / العدد', ...num.map((c) => `${c.label_en} / ${c.label_ar}`)]).font = { bold: true };
  for (const g of run.groups) groups.addRow([safe(g.label), g.count, ...num.map((c) => g.sums[c.code] ?? 0)]);
  groups.addRow(['Total / المجموع', run.totals.count, ...num.map((c) => run.totals.sums[c.code] ?? 0)]).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
