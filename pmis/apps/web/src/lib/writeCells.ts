import { pastedValue, type PastedField } from './rangePaste';

/**
 * G3-1 — the ONE write core for paste and fill (must-have م-13).
 * Paste and fill-down share this kernel: the same guards, the same skip
 * reasons, the same audit link, the same undo. No second implementation.
 *
 * Rules, in order (a cell that fails a guard is skipped, never written):
 *   1. frozen_baseline (P3-2): an APPROVED record is the frozen baseline —
 *      its approved version stays in force, so a paste into it is blocked and
 *      the change goes through a new version / change control (CCB) only.
 *      There is no separate frozen-baseline register object on main (plan
 *      baselines freeze plan dates only), so the approved state IS the
 *      frozen baseline here; when the PMO baseline object lands, this guard
 *      gains a second clause and nothing else changes.
 *   2. workflow_state (P3-5): in_review / in_approval / voided records are
 *      not editable at all — the database (reg_save_record) refuses them too;
 *      the client pre-check only saves the wasted PATCH and names the reason.
 *   3. no_edit_right: the record's allowed_actions lack 'edit'.
 *   4. column_locked: the column is locked (register_column_locks).
 *   5. computed (م-8): derived / formula fields are computed at read time
 *      and are never paste targets.
 *   6. the pasted text itself: empty, not a number, not an ISO date,
 *      not in the list, or a type the grid cannot edit inline.
 * One write door (package I): when a bulk transport is supplied the whole
 * operation is ONE server bulk-patch call (the #3998 endpoint, one
 * transaction, one bulk_action_id, per-cell applied/skipped/failed). The
 * per-record PATCH transport remains only for callers that have not wired
 * the bulk door yet; the grid hook wires the bulk door, so paste/fill never
 * fan out into N PATCHes. A version conflict is a skipped cell with a clear
 * reason and the optimistic value is rolled back (م-7). Undo (م-5) restores
 * the before-values by record id — never by row position, so it stays
 * correct after a sort or a filter — as one inverse bulk call under a new
 * bulk id (inverse PATCHes only on the legacy transport).
 */

export type GridRecordState = 'entry' | 'in_review' | 'in_approval' | 'approved' | 'voided';

export interface WriteRecord {
  id: string;
  version: number;
  state: GridRecordState | string;
  allowed_actions: string[];
  data: Record<string, unknown>;
}

export interface WriteField extends PastedField {
  /** The column is locked (register_column_locks). */
  locked?: boolean;
}

export interface WriteCellInput {
  record: WriteRecord;
  field: WriteField;
  text: string;
}

export type SkipReason =
  | 'frozen_baseline'
  | 'workflow_state'
  | 'no_edit_right'
  | 'column_locked'
  | 'computed'
  | 'empty'
  | 'type_not_pasteable'
  | 'not_a_number'
  | 'date_not_iso'
  | 'not_in_list'
  | 'version_conflict'
  | 'save_failed'
  | 'cancelled';

export interface SkippedCell {
  recordId: string;
  fieldCode: string;
  reason: SkipReason;
  detail?: string;
}

export interface WritePatchResult {
  recordId: string;
  version: number;
}

export interface UndoResult {
  bulkActionId: string;
  done: number;
  skipped: SkippedCell[];
}

export interface WriteCellsResult {
  bulkActionId: string;
  done: number;
  skipped: SkippedCell[];
  /** The undo handle (session only): one step, inverse PATCHes by record id. Null when nothing was written. */
  undo: (() => Promise<UndoResult>) | null;
}

export type WriteCellsOutcome =
  | { status: 'over_limit'; maxCells: number; attempted: number }
  | { status: 'needs_confirm'; affected: number; wouldSkip: number; skippedPreview: SkippedCell[] }
  | { status: 'done'; result: WriteCellsResult };

/** One cell of the single bulk-patch door (#3998 contract). */
export interface BulkWriteCell { record: WriteRecord; fieldCode: string; value: unknown }
export interface BulkWriteOutcome {
  applied: Array<{ recordId: string; fieldCode: string; version: number }>;
  skipped: SkippedCell[];
}
export type BulkWriteTransport = (args: {
  cells: BulkWriteCell[];
  bulkActionId: string;
  signal?: AbortSignal;
}) => Promise<BulkWriteOutcome>;

export interface WriteCellsOptions {
  /** From grid_menus.paste_max_cells (5,000 by default, org-configurable). */
  maxCells: number;
  /** Pre-write confirmation above this many writable cells (100 by default, decision 15). */
  confirmThreshold?: number;
  /** True once the user confirmed a large operation. */
  confirmed?: boolean;
  bulkActionId?: string;
  patch: (args: { record: WriteRecord; data: Record<string, unknown>; bulkActionId: string }) => Promise<WritePatchResult>;
  /** The one write door: preferred over `patch` whenever supplied. */
  bulkPatch?: BulkWriteTransport;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  applyOptimistic?: (recordId: string, data: Record<string, unknown>) => void;
  revertOptimistic?: (recordId: string, before: Record<string, unknown>) => void;
}

export const DEFAULT_PASTE_MAX_CELLS = 5000;
export const DEFAULT_CONFIRM_THRESHOLD = 100;

/** One bulk id per operation. crypto.randomUUID where available, with a fallback. */
export function newBulkActionId(): string {
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `bulk-${Date.now().toString(16)}-${Math.floor(Math.random() * 0xffffffffffff).toString(16)}`;
}

function isVersionConflict(e: unknown): boolean {
  const err = e as { status?: number; code?: string; message?: string } | null;
  if (!err || typeof err !== 'object') return false;
  return (
    err.status === 409 ||
    err.status === 412 ||
    err.code === 'version_conflict' ||
    err.code === 'precondition_failed' ||
    /version/i.test(err.message ?? '')
  );
}

/** The first guard a cell fails, or null when it may be written. */
export function guardCell(input: WriteCellInput): SkipReason | null {
  const { record, field } = input;
  if (record.state === 'approved') return 'frozen_baseline';
  if (record.state !== 'entry') return 'workflow_state';
  if (!record.allowed_actions.includes('edit')) return 'no_edit_right';
  if (field.locked) return 'column_locked';
  if (field.derived) return 'computed';
  return null;
}

export async function writeCells(cells: WriteCellInput[], opts: WriteCellsOptions): Promise<WriteCellsOutcome> {
  const maxCells = opts.maxCells;
  const confirmThreshold = opts.confirmThreshold ?? DEFAULT_CONFIRM_THRESHOLD;
  if (cells.length > maxCells) {
    return { status: 'over_limit', maxCells, attempted: cells.length };
  }

  // Guards + conversion first: nothing is written before every cell is judged,
  // so the confirm dialog can show the true affected / skipped counts.
  const skipped: SkippedCell[] = [];
  const writable: Array<{ input: WriteCellInput; value: unknown }> = [];
  for (const input of cells) {
    const guard = guardCell(input);
    if (guard) {
      skipped.push({ recordId: input.record.id, fieldCode: input.field.code, reason: guard });
      continue;
    }
    const parsed = pastedValue(input.text, input.field);
    if (!parsed.ok) {
      skipped.push({ recordId: input.record.id, fieldCode: input.field.code, reason: parsed.reason, detail: parsed.detail });
      continue;
    }
    writable.push({ input, value: parsed.value });
  }

  if (writable.length > confirmThreshold && !opts.confirmed) {
    return { status: 'needs_confirm', affected: writable.length, wouldSkip: skipped.length, skippedPreview: skipped };
  }

  const bulkActionId = opts.bulkActionId ?? newBulkActionId();

  // One PATCH per record (last write wins on a repeated cell).
  const byRecord = new Map<string, { record: WriteRecord; data: Record<string, unknown>; fields: string[] }>();
  for (const { input, value } of writable) {
    let g = byRecord.get(input.record.id);
    if (!g) {
      g = { record: input.record, data: {}, fields: [] };
      byRecord.set(input.record.id, g);
    }
    if (!g.fields.includes(input.field.code)) g.fields.push(input.field.code);
    g.data[input.field.code] = value;
  }

  const written: Array<{ record: WriteRecord; before: Record<string, unknown>; after: Record<string, unknown>; version: number }> = [];
  let done = 0;
  const total = writable.length;
  if (opts.bulkPatch && byRecord.size > 0) {
    if (opts.signal?.aborted) {
      for (const g of byRecord.values()) for (const code of g.fields) skipped.push({ recordId: g.record.id, fieldCode: code, reason: 'cancelled' });
    } else {
      const cells: BulkWriteCell[] = [];
      for (const g of byRecord.values()) {
        const before: Record<string, unknown> = {};
        for (const code of g.fields) { before[code] = g.record.data[code] ?? null; cells.push({ record: g.record, fieldCode: code, value: g.data[code] }); }
        opts.applyOptimistic?.(g.record.id, g.data);
        written.push({ record: g.record, before, after: { ...g.data }, version: g.record.version });
      }
      try {
        const out = await opts.bulkPatch({ cells, bulkActionId, signal: opts.signal });
        const appliedByRecord = new Map<string, { fields: string[]; version: number }>();
        for (const a of out.applied) {
          const e = appliedByRecord.get(a.recordId) ?? { fields: [], version: a.version };
          e.fields.push(a.fieldCode); e.version = a.version; appliedByRecord.set(a.recordId, e);
        }
        done = out.applied.length;
        skipped.push(...out.skipped);
        // Roll back only the cells the server did not apply; keep applied cells optimistic until refetch.
        for (const w of written) {
          const applied = new Set(appliedByRecord.get(w.record.id)?.fields ?? []);
          const revert: Record<string, unknown> = {};
          for (const code of Object.keys(w.after)) if (!applied.has(code)) revert[code] = w.before[code];
          if (Object.keys(revert).length) opts.revertOptimistic?.(w.record.id, revert);
          w.version = appliedByRecord.get(w.record.id)?.version ?? w.version;
          w.before = Object.fromEntries(Object.entries(w.before).filter(([code]) => applied.has(code)));
          w.after = Object.fromEntries(Object.entries(w.after).filter(([code]) => applied.has(code)));
        }
        for (let i = written.length - 1; i >= 0; i--) if (Object.keys(written[i]!.after).length === 0) written.splice(i, 1);
        opts.onProgress?.(done, total);
      } catch (e) {
        for (const w of written) opts.revertOptimistic?.(w.record.id, w.before);
        written.length = 0;
        const reason: SkipReason = isVersionConflict(e) ? 'version_conflict' : 'save_failed';
        for (const c of cells) skipped.push({ recordId: c.record.id, fieldCode: c.fieldCode, reason, detail: (e as { message?: string })?.message });
      }
    }
  }
  for (const g of opts.bulkPatch ? [] : byRecord.values()) {
    if (opts.signal?.aborted) {
      for (const code of g.fields) skipped.push({ recordId: g.record.id, fieldCode: code, reason: 'cancelled' });
      continue;
    }
    const before: Record<string, unknown> = {};
    for (const code of g.fields) before[code] = g.record.data[code] ?? null;
    opts.applyOptimistic?.(g.record.id, g.data);
    try {
      const res = await opts.patch({ record: g.record, data: g.data, bulkActionId });
      done += g.fields.length;
      written.push({ record: g.record, before, after: { ...g.data }, version: res.version });
      opts.onProgress?.(done, total);
    } catch (e) {
      opts.revertOptimistic?.(g.record.id, before);
      const reason: SkipReason = isVersionConflict(e) ? 'version_conflict' : 'save_failed';
      for (const code of g.fields) {
        skipped.push({ recordId: g.record.id, fieldCode: code, reason, detail: (e as { message?: string })?.message });
      }
    }
  }
  let undone = false;
  const undo =
    written.length === 0
      ? null
      : async (): Promise<UndoResult> => {
          if (undone) return { bulkActionId, done: 0, skipped: [] };
          undone = true;
          const undoBulkId = newBulkActionId();
          let undoneCount = 0;
          const undoSkipped: SkippedCell[] = [];
          if (opts.bulkPatch) {
            const cells: BulkWriteCell[] = written.flatMap((w) =>
              Object.entries(w.before).map(([fieldCode, value]) => ({ record: { ...w.record, version: w.version }, fieldCode, value })));
            try {
              const out = await opts.bulkPatch({ cells, bulkActionId: undoBulkId });
              return { bulkActionId: undoBulkId, done: out.applied.length, skipped: out.skipped };
            } catch (e) {
              const reason: SkipReason = isVersionConflict(e) ? 'version_conflict' : 'save_failed';
              return { bulkActionId: undoBulkId, done: 0, skipped: cells.map((c) => ({ recordId: c.record.id, fieldCode: c.fieldCode, reason, detail: (e as { message?: string })?.message })) };
            }
          }
          for (const w of written) {
            const record = { ...w.record, version: w.version };
            try {
              await opts.patch({ record, data: w.before, bulkActionId: undoBulkId });
              undoneCount += Object.keys(w.before).length;
            } catch (e) {
              const reason: SkipReason = isVersionConflict(e) ? 'version_conflict' : 'save_failed';
              for (const code of Object.keys(w.before)) {
                undoSkipped.push({ recordId: w.record.id, fieldCode: code, reason, detail: (e as { message?: string })?.message });
              }
            }
          }
          return { bulkActionId: undoBulkId, done: undoneCount, skipped: undoSkipped };
        };

  return { status: 'done', result: { bulkActionId, done, skipped, undo } };
}
