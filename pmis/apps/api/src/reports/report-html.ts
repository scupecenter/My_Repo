import { escapeHtml } from '../pdf/pdf.service';
import { COLOUR_CSS, WIDTH_PX } from './report-layout';
import type { ReportRun } from './reports.service';

/**
 * The HTML of a report run for the PDF engine: product name, title, filters, the as-of stamp, the groups with totals and the rows. Bilingual: the title and
 * column labels are given in both languages (Arabic first line right to left), so one file reads for either audience.
 */
export function reportHtml(run: ReportRun, logo?: string | null): string {
  const num = run.columns.filter((c) => c.kind === 'number');
  const filters = [run.params.from && `from ${run.params.from}`, run.params.to && `to ${run.params.to}`, `group by ${run.params.group_by}`].filter(Boolean).join(' | ');
  const groups = `<table><thead><tr><th>Group / المجموعة</th><th>Count / العدد</th>${num.map((c) => `<th>${escapeHtml(c.label_en)} / ${escapeHtml(c.label_ar)}</th>`).join('')}</tr></thead><tbody>`
    + run.groups.map((g) => `<tr><td>${escapeHtml(g.label)}</td><td>${g.count}</td>${num.map((c) => `<td>${g.sums[c.code] ?? 0}</td>`).join('')}</tr>`).join('')
    + `<tr style="font-weight:bold"><td>Total / المجموع</td><td>${run.totals.count}</td>${num.map((c) => `<td>${run.totals.sums[c.code] ?? 0}</td>`).join('')}</tr></tbody></table>`;
  const paint = new Map((run.cell_colours ?? []).map((k) => [`${k.row}|${k.column}`, k.colour]));
  const rows = `<table><thead><tr>${run.columns.map((c) => { const w = WIDTH_PX[c.width ?? 'normal']; return `<th${w ? ` style="min-width:${w}px;width:${w}px"` : ''}>${escapeHtml(c.label_en)}<br>${escapeHtml(c.label_ar)}</th>`; }).join('')}</tr></thead><tbody>`
    + run.rows.map((r, i) => `<tr>${run.columns.map((c) => { const k = paint.get(`${i}|${c.code}`); return `<td${k ? ` style="background:${COLOUR_CSS[k]}"` : ''}>${escapeHtml(r[c.code])}</td>`; }).join('')}</tr>`).join('') + '</tbody></table>';
  const head = [run.brand.header_en, run.brand.header_ar].filter((h) => h).map((h) => escapeHtml(h)).join(' | ');
  return `${logo ? `<img src="${logo}" alt="" style="max-height:48px">` : ''}<div style="font-weight:bold">Telecom Site Delivery Workspace</div>${head ? `<div>${head}</div>` : ''}<h1>${escapeHtml(run.title_en)} | <span dir="rtl">${escapeHtml(run.title_ar)}</span></h1>`
    + `<p>${escapeHtml(filters)}<br>As of / كما في: ${escapeHtml(run.as_of)}${run.truncated ? ` | first ${run.rows.length} rows only` : ''}</p>`
    + `${groups}<h2 style="font-size:13px;margin-top:14px">Rows / الصفوف (${run.rows.length})</h2>${rows}`;
}

/** The report as a Word document: an HTML file that Word opens (`.doc`), with the same content as the PDF. No library is added. */
export function reportWordDoc(run: ReportRun, logo?: string | null): string {
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8">`
    + `<title>${escapeHtml(run.title_en)}</title><style>@page { size: A4 landscape; margin: 14mm 12mm } body { font-family: Calibri, Arial, sans-serif; font-size: 10pt } table { border-collapse: collapse; width: 100% } th, td { border: 1px solid #bbb; padding: 3px 5px } th { background: #eee }</style></head><body>${reportHtml(run, logo)}</body></html>`;
}
