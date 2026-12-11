import { parseTsv } from './rangeClip';

/**
 * C3-5: a paste that runs past the loaded rows creates the missing rows.
 * The plan splits a pasted block into the cells that update loaded rows (saved through the existing one-record edit path) and the
 * rows past it that must be created (POST /registers/:key/records/bulk-create). Nothing here writes: the caller shows the plan in
 * the preview, then applies it. Parsing follows the G3-3 range-paste design (Arabic-Indic digits, ISO dates only, list values by
 * value or label), so the paste core of C3-3 can reuse this parser instead of building a second one.
 */

/** The most cells one paste may hold (G3 decision Q-4). A bigger block is refused whole, never half-applied. */
export const PASTE_MAX_CELLS = 5000;

export type PasteColumn = {
  code: string;
  type: string;
  required: boolean;
  readOnly: boolean;
  locked: boolean;
  defaultValue?: unknown;
  options?: { value: string; label_en: string; label_ar?: string | null }[];
  allowOther?: boolean;
};

export type PasteRejectReason =
  | 'missing_required'
  | 'unparseable'
  | 'not_editable'
  | 'unsupported_type'
  | 'no_create'
  | 'too_many_new_rows'
  | 'outside_columns';

export type PasteRejected = { row: number; col?: string; reason: PasteRejectReason };
export type PasteUpdate = { rowIndex: number; recordId: string; data: Record<string, unknown> };
export type PastePlan = {
  updates: PasteUpdate[];
  creates: { rowIndex: number; data: Record<string, unknown>; site_id: string | null }[];
  rejected: PasteRejected[];
  /** The block holds more than PASTE_MAX_CELLS cells: refuse it whole. */
  tooManyCells: boolean;
  newRowCount: number;
  updateCellCount: number;
};

/** Arabic-Indic digits and separators read as their Latin equivalents (٠-٩, ٫, ٬). */
export function normalizeNumberText(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/٬/g, '')
    .trim();
}

export type ParsedCell = { ok: true; value: unknown } | { ok: false; reason: PasteRejectReason };

/** One pasted cell read as the value of its field. An empty cell is no value at all (it never clears the cell). */
export function parsePastedValue(text: string, field: PasteColumn): ParsedCell {
  const raw = text.trim();
  if (raw === '') return { ok: true, value: undefined };
  if (field.readOnly || field.locked) return { ok: false, reason: 'not_editable' };
  switch (field.type) {
    case 'number': {
      const pct = raw.endsWith('%');
      const n = normalizeNumberText(pct ? raw.slice(0, -1) : raw);
      if (!/^-?\d+(\.\d+)?$/.test(n)) return { ok: false, reason: 'unparseable' };
      const v = Number(n);
      return { ok: true, value: pct ? v / 100 : v };
    }
    case 'date': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) return { ok: false, reason: 'unparseable' };
      return { ok: true, value: raw };
    }
    case 'yes_no': {
      const low = raw.toLowerCase();
      if (['yes', 'true', '1', 'نعم'].includes(low)) return { ok: true, value: true };
      if (['no', 'false', '0', 'لا'].includes(low)) return { ok: true, value: false };
      return { ok: false, reason: 'unparseable' };
    }
    case 'list': {
      const low = raw.toLowerCase();
      const hit = field.options?.find((o) => o.value.toLowerCase() === low || o.label_en.toLowerCase() === low || (o.label_ar ?? '').toLowerCase() === low);
      if (hit) return { ok: true, value: hit.value };
      if (field.allowOther) return { ok: true, value: raw };
      return { ok: false, reason: 'unparseable' };
    }
    case 'multi_list': {
      const parts = raw.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
      const values: string[] = [];
      for (const part of parts) {
        const low = part.toLowerCase();
        const hit = field.options?.find((o) => o.value.toLowerCase() === low || o.label_en.toLowerCase() === low || (o.label_ar ?? '').toLowerCase() === low);
        if (!hit) return { ok: false, reason: 'unparseable' };
        values.push(hit.value);
      }
      return { ok: true, value: values };
    }
    case 'text':
      return { ok: true, value: raw };
    default:
      return { ok: false, reason: 'unsupported_type' };
  }
}

export function planPasteCreate(input: {
  /** The clipboard text (TSV: tab between cells, a line per row). */
  text: string;
  /** 0-based row the block starts on, in the loaded rows. */
  anchorRow: number;
  /** 0-based column the block starts on, in `columns`. */
  anchorCol: number;
  columns: PasteColumn[];
  /** The ids of the loaded rows, in order. */
  rowIds: string[];
  /** The site of each loaded row (null for a register with no site); a created row takes the site of the row the paste started on. */
  siteIds: (string | null)[];
  /** The organisation setting `paste_create` (off by default): without it the overflow rows are rejected, never created. */
  canCreate: boolean;
  /** The organisation setting `paste_create_max_rows` (default 500). */
  maxNewRows: number;
}): PastePlan {
  const rows = parseTsv(input.text);
  const empty: PastePlan = { updates: [], creates: [], rejected: [], tooManyCells: false, newRowCount: 0, updateCellCount: 0 };
  const cells = rows.reduce((n, r) => n + r.length, 0);
  if (cells > PASTE_MAX_CELLS) return { ...empty, tooManyCells: true };
  const plan: PastePlan = { ...empty };
  const anchorSite = input.siteIds[Math.min(Math.max(input.anchorRow, 0), Math.max(input.siteIds.length - 1, 0))] ?? null;
  rows.forEach((cellsRow, i) => {
    const targetRow = input.anchorRow + i;
    // A row of nothing but empty cells pastes nothing.
    if (cellsRow.every((c) => c.trim() === '')) return;
    const data: Record<string, unknown> = {};
    let outside = false;
    cellsRow.forEach((text, j) => {
      const field = input.columns[input.anchorCol + j];
      if (!field) { if (text.trim() !== '') outside = true; return; }
      if (text.trim() === '') return;
      const parsed = parsePastedValue(text, field);
      if (!parsed.ok) { plan.rejected.push({ row: targetRow, col: field.code, reason: parsed.reason }); return; }
      if (parsed.value !== undefined) data[field.code] = parsed.value;
    });
    if (outside) plan.rejected.push({ row: targetRow, reason: 'outside_columns' });
    if (Object.keys(data).length === 0) return;
    if (targetRow < input.rowIds.length) {
      plan.updates.push({ rowIndex: targetRow, recordId: input.rowIds[targetRow]!, data });
      plan.updateCellCount += Object.keys(data).length;
      return;
    }
    if (!input.canCreate) { plan.rejected.push({ row: targetRow, reason: 'no_create' }); return; }
    // A created row is filled from the column defaults first (field defaults, migration 0254); a required field still empty rejects the row.
    for (const field of input.columns) {
      if (field.required && data[field.code] === undefined) {
        if (field.defaultValue !== undefined) data[field.code] = field.defaultValue;
        else { plan.rejected.push({ row: targetRow, reason: 'missing_required' }); return; }
      }
    }
    plan.creates.push({ rowIndex: targetRow, data, site_id: anchorSite });
  });
  if (plan.creates.length > input.maxNewRows) {
    const kept = plan.creates.slice(0, input.maxNewRows);
    const dropped = plan.creates.slice(input.maxNewRows);
    dropped.forEach((c) => plan.rejected.push({ row: c.rowIndex, reason: 'too_many_new_rows' }));
    plan.creates = kept;
  }
  plan.newRowCount = plan.creates.length;
  return plan;
}
