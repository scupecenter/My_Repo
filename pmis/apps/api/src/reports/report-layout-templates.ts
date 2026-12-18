/**
 * C1-15 (migration 10322): the pure layout-template catalogue and the A4
 * print preview renderer. No database, no session. The preview renders
 * through the same A4 layout the PDF export uses (header/logo, footer,
 * page numbers), so the preview never drifts from the printed page, and it
 * warns when the report overflows the page (too many rows, too many columns
 * for A4) — before anything is saved.
 */

export type LayoutKind = 'narrow_table' | 'cards' | 'chart';

export interface LayoutTemplateDefinition {
  density: 'compact' | 'comfortable';
  show_totals: boolean;
  card_fields?: string[];
  chart?: { type: 'bar' | 'line' | 'pie' };
  print: { page_size: 'A4'; orientation: 'portrait' | 'landscape'; simplified: boolean };
}

export interface LayoutTemplate {
  key: string;
  name_en: string;
  name_ar: string;
  kind: LayoutKind;
  definition: LayoutTemplateDefinition;
  scope: 'personal' | 'shared';
  is_default?: boolean;
}

/** The three built-in templates, exactly as seeded by migration 10322. */
export const BUILT_IN_TEMPLATES: LayoutTemplate[] = [
  {
    key: 'narrow_table', name_en: 'Narrow table', name_ar: 'جدول ضيق', kind: 'narrow_table', scope: 'shared', is_default: true,
    definition: { density: 'compact', show_totals: true, print: { page_size: 'A4', orientation: 'portrait', simplified: false } },
  },
  {
    key: 'cards', name_en: 'Cards', name_ar: 'بطاقات', kind: 'cards', scope: 'shared',
    definition: { density: 'comfortable', show_totals: false, card_fields: ['name', 'status'], print: { page_size: 'A4', orientation: 'portrait', simplified: false } },
  },
  {
    key: 'chart', name_en: 'Chart', name_ar: 'رسم بياني', kind: 'chart', scope: 'shared',
    definition: { density: 'comfortable', show_totals: true, chart: { type: 'bar' }, print: { page_size: 'A4', orientation: 'landscape', simplified: false } },
  },
];

export interface LayoutOverrides {
  hidden_columns?: string[];
  column_order?: string[];
  column_widths?: Record<string, number>;
}

export interface ResolvedLayout {
  template_key: string;
  kind: LayoutKind;
  density: 'compact' | 'comfortable';
  show_totals: boolean;
  /** The columns in display order, after the overrides. */
  columns: string[];
  /** The card fields of a cards layout, or null. */
  card_fields: string[] | null;
  chart: { type: 'bar' | 'line' | 'pie' } | null;
  print: LayoutTemplateDefinition['print'];
}

/** Apply a template to a report's columns, honouring the per-report overrides. */
export function applyTemplate(
  template: LayoutTemplate,
  columns: string[],
  overrides: LayoutOverrides = {},
): ResolvedLayout {
  let ordered = [...columns];
  if (overrides.column_order?.length) {
    const wanted = overrides.column_order.filter((c) => ordered.includes(c));
    ordered = [...wanted, ...ordered.filter((c) => !wanted.includes(c))];
  }
  if (overrides.hidden_columns?.length) ordered = ordered.filter((c) => !overrides.hidden_columns!.includes(c));
  return {
    template_key: template.key,
    kind: template.kind,
    density: template.definition.density,
    show_totals: template.definition.show_totals,
    columns: ordered,
    card_fields: template.definition.card_fields ?? null,
    chart: template.definition.chart ?? null,
    print: template.definition.print,
  };
}

/** The A4 page budget: portrait fits 6 columns at readable width, landscape 9; a page holds about 38 compact rows (25 comfortable). */
export function a4ColumnBudget(orientation: 'portrait' | 'landscape'): number {
  return orientation === 'portrait' ? 6 : 9;
}

export function a4RowsPerPage(density: 'compact' | 'comfortable'): number {
  return density === 'compact' ? 38 : 25;
}

export interface PrintPreviewInput {
  title: string;
  header?: string;
  footer?: string;
  logo_text?: string;
  columns: string[];
  rows: Record<string, unknown>[];
  totals?: Record<string, number>;
}

export interface PrintPreview {
  html: string;
  warnings: string[];
  pages_estimate: number;
  rows: number;
  columns: number;
}

function esc(v: unknown): string {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Render the print preview HTML (A4, header/logo, footer, page numbers).
 * Pure and read-only: nothing is written before the layout is saved.
 */
export function renderPrintPreview(
  template: LayoutTemplate,
  input: PrintPreviewInput,
  rowsLimit: number,
): PrintPreview {
  const warnings: string[] = [];
  const orientation = template.definition.print.orientation;
  const budget = a4ColumnBudget(orientation);
  if (input.columns.length > budget) {
    warnings.push(`The table has ${input.columns.length} columns but A4 ${orientation} fits ${budget} at readable width; extra columns will wrap or be cut.`);
  }
  const shownRows = input.rows.slice(0, rowsLimit);
  if (input.rows.length > rowsLimit) {
    warnings.push(`Showing the first ${rowsLimit} of ${input.rows.length} rows; narrow the report or raise the print row limit before printing.`);
  }
  const perPage = a4RowsPerPage(template.definition.density);
  const pages = Math.max(1, Math.ceil(shownRows.length / perPage));
  const body =
    template.kind === 'cards'
      ? shownRows.map((r) => {
          const fields = template.definition.card_fields ?? input.columns.slice(0, 3);
          return `<div class="card">${fields.map((f) => `<div><strong>${esc(f)}</strong>: ${esc(r[f])}</div>`).join('')}</div>`;
        }).join('')
      : `<table><thead><tr>${input.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
          shownRows.map((r) => `<tr>${input.columns.map((c) => `<td>${esc(r[c])}</td>`).join('')}</tr>`).join('')
        }</tbody>${
          template.definition.show_totals && input.totals
            ? `<tfoot><tr>${input.columns.map((c) => `<td>${input.totals![c] !== undefined ? esc(input.totals![c]) : ''}</td>`).join('')}</tr></tfoot>`
            : ''
        }</table>`;
  const chartNote = template.kind === 'chart'
    ? `<p class="chart-note">Chart (${template.definition.chart?.type ?? 'bar'}) + summary table.</p>` : '';
  const html = [
    `<div class="print-preview" data-page-size="A4" data-orientation="${orientation}">`,
    `<header><span class="logo">${esc(input.logo_text ?? '')}</span><h1>${esc(input.title)}</h1>${input.header ? `<p>${esc(input.header)}</p>` : ''}</header>`,
    chartNote, body,
    `<footer>${esc(input.footer ?? '')} — Page 1 of ${pages}</footer>`,
    `</div>`,
  ].join('');
  return { html, warnings, pages_estimate: pages, rows: shownRows.length, columns: input.columns.length };
}
