import type { SkippedCell, SkipReason, WriteCellInput, WriteField, WriteRecord } from './writeCells';

/**
 * G3-3 — range selection over the register list view (loaded page only) and the
 * paste/fill input builders over G3-1's writeCells core. Nothing here touches
 * React or the network: the page builds the sources from its rows and columns,
 * these functions turn a rectangle + a TSV block into WriteCellInputs, and
 * writeCells judges every cell (guards, conversion, confirm, undo).
 *
 * The rectangle is over the visible columns of the list (row number, site,
 * region, type, field columns, state, ball) and the loaded rows only — the
 * list is paged at 100, server-sorted, so a range never crosses pages (م-10:
 * the footer says "loaded page only"). A plain click still opens the record
 * drawer; Shift+click extends the range and never opens it.
 */

/** One corner of a selection: r = index into the loaded rows, c = index into the visible columns. */
export interface RangeCell {
  r: number;
  c: number;
}

export interface RangeSel {
  a: RangeCell;
  b: RangeCell;
}

/** A normalised rectangle (r0 <= r1, c0 <= c1), in reading order. */
export interface Rect {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export function normaliseRect(sel: RangeSel | null): Rect | null {
  if (!sel) return null;
  return {
    r0: Math.min(sel.a.r, sel.b.r),
    r1: Math.max(sel.a.r, sel.b.r),
    c0: Math.min(sel.a.c, sel.b.c),
    c1: Math.max(sel.a.c, sel.b.c),
  };
}

export function inRect(rect: Rect | null, r: number, c: number): boolean {
  return rect !== null && r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
}

/**
 * One position of the range: the record on that row and the field of that
 * column — null when the column is not a field column (site, state, row
 * number, ball): never a paste target, and not counted as skipped.
 */
export interface RangeSource {
  record: WriteRecord;
  field: WriteField | null;
}

/**
 * The paste inputs for a TSV block over a range (SiteMasterGrid N-054, same
 * rules): one pasted value fills the whole range; a block starts at the
 * top-left cell of the range. Positions past the loaded rows or past the
 * visible columns are dropped; a non-field column takes no value.
 */
export function pasteInputs(
  sources: Array<Array<RangeSource | null>>,
  grid: string[][],
  rect: Rect,
): WriteCellInput[] {
  if (grid.length === 0) return [];
  const single = grid.length === 1 && (grid[0]?.length ?? 0) === 1;
  const rows = single ? rect.r1 - rect.r0 + 1 : grid.length;
  const cols = single ? rect.c1 - rect.c0 + 1 : Math.max(...grid.map((g) => g.length));
  const out: WriteCellInput[] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const r = rect.r0 + i;
      const c = rect.c0 + j;
      const src = sources[r]?.[c];
      if (!src || !src.field) continue;
      const text = single ? grid[0]![0]! : (grid[i]?.[j] ?? '');
      out.push({ record: src.record, field: src.field, text });
    }
  }
  return out;
}

/**
 * The fill-down inputs: the display text of the top cell of each column,
 * copied to the rows below it — through pastedValue, like a paste, so a
 * display text the grid cannot parse back is skipped with its reason (§3.4).
 * topTexts[c] is the display text of the top cell in column c.
 */
export function fillInputs(
  sources: Array<Array<RangeSource | null>>,
  rect: Rect,
  topTexts: string[],
): WriteCellInput[] {
  const out: WriteCellInput[] = [];
  for (let c = rect.c0; c <= rect.c1; c++) {
    const text = topTexts[c] ?? '';
    for (let r = rect.r0 + 1; r <= rect.r1; r++) {
      const src = sources[r]?.[c];
      if (!src || !src.field) continue;
      out.push({ record: src.record, field: src.field, text });
    }
  }
  return out;
}

/** The skipped cells grouped by reason (most first), for the footer list (م-3). */
export interface SkipGroup {
  reason: SkipReason;
  count: number;
  /** Up to three samples, so the footer can show the pasted text that failed. */
  samples: SkippedCell[];
}

export function groupSkips(skipped: SkippedCell[]): SkipGroup[] {
  const by = new Map<SkipReason, SkippedCell[]>();
  for (const s of skipped) {
    const g = by.get(s.reason);
    if (g) g.push(s);
    else by.set(s.reason, [s]);
  }
  return [...by.entries()]
    .map(([reason, cells]) => ({ reason, count: cells.length, samples: cells.slice(0, 3) }))
    .sort((a, b) => b.count - a.count);
}
