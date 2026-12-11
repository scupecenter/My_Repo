import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterField, RegisterRecord } from '@/api/types';
import { INLINE_TYPES } from '@/components/GridCellEditor';
import { rectCells, toTsv } from '@/lib/rangeClip';
import { copyText } from '@/lib/uiExtras';
import { fillColumn, type FillPattern } from '@/lib/rangeFill';
import { clearValueFor, type ClearSettings } from '@/lib/rangeCut';
import { useWriteCells } from '@/lib/useWriteCells';
import type {
  SkippedCell,
  WriteCellInput,
  WriteCellsOutcome,
  WriteField,
} from '@/lib/writeCells';
import type { PastedFieldType } from '@/lib/rangePaste';

/**
 * C3-2 — the range-selection hook of the register list view (G3-3's
 * selection UI lands here; C3-3 extends it with copy/paste, C3-4 with the
 * status bar). The list view only — the virtualised grid view (RegisterGrid)
 * gets the same hook in C3-6, and the wide layout keeps its own editing.
 *
 * Selection is a rectangle over the LOADED page only (the list is paged and
 * sorted server-side; a range never crosses pages). Plain click still opens
 * the record drawer; Shift+click extends the range and never opens it.
 * Every write goes through the shared writeCells kernel (guards, one
 * bulk_action_id, one-step undo by record id).
 *
 * Fill handle: the handle sits on the inline-end bottom corner of the
 * selection's end cell (RTL-aware). Dragging down fills the dragged rows
 * with the series (or a copy); dragging right copies the anchor column
 * into the dragged columns. Touch never needs the drag: the selection bar
 * carries the same Fill buttons.
 */

export interface RangePos {
  r: number;
  c: number;
}
export interface RangeSel {
  a: RangePos;
  b: RangePos;
}
export interface RangeNote {
  done: number;
  skipped: SkippedCell[];
}
export interface PendingConfirm {
  affected: number;
  wouldSkip: number;
  skippedPreview: SkippedCell[];
  run: () => void;
}
export interface DragPreview {
  to: RangePos;
  /** 'down' = series into the dragged rows; 'right' = copy into the dragged columns. */
  dir: 'down' | 'right';
  /** The first values that would be written (first column, at most 5) for the preview line. */
  sample: string[];
}

const PASTEABLE: Record<string, PastedFieldType> = {
  text: 'text',
  number: 'number',
  date: 'date',
  list: 'list',
};

export function toWriteField(f: RegisterField): WriteField {
  return {
    code: f.code,
    field_type: PASTEABLE[f.type] ?? 'user',
    options: f.options,
    derived: f.read_only === true,
    locked: f.locked === true,
  };
}

export function normSel(sel: RangeSel): { r0: number; r1: number; c0: number; c1: number } {
  return {
    r0: Math.min(sel.a.r, sel.b.r),
    r1: Math.max(sel.a.r, sel.b.r),
    c0: Math.min(sel.a.c, sel.b.c),
    c1: Math.max(sel.a.c, sel.b.c),
  };
}

export interface UseRangeGridArgs {
  registerKey: string;
  enabled: boolean;
  rows: RegisterRecord[];
  /** Editable field columns, in display order (INLINE_TYPES, not read-only). */
  cols: RegisterField[];
  fillPattern: FillPattern;
  clear: ClearSettings;
  cellText: (record: RegisterRecord, field: RegisterField) => string;
  notify: (message: string, kind?: 'ok' | 'err') => void;
}

export function useRangeGrid(args: UseRangeGridArgs) {
  const { t, i18n } = useTranslation();
  const { registerKey, enabled, rows, cols, fillPattern, clear, cellText, notify } = args;
  const write = useWriteCells(registerKey);
  const [sel, setSel] = useState<RangeSel | null>(null);
  const [cutMark, setCutMark] = useState<RangeSel | null>(null);
  const [note, setNote] = useState<RangeNote | null>(null);
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [drag, setDrag] = useState<DragPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const anchorRef = useRef<RangePos | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const colIndex = useCallback(
    (colId: string) => {
      if (!colId.startsWith('f:')) return -1;
      const code = colId.slice(2);
      return cols.findIndex((c) => c.code === code);
    },
    [cols],
  );

  const rect = sel ? normSel(sel) : null;
  const isSelected = useCallback(
    (r: number, c: number) => rect !== null && r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1,
    [rect],
  );
  const isEndCell = useCallback(
    (r: number, c: number) => rect !== null && r === rect.r1 && c === rect.c1,
    [rect],
  );
  const isCutMarked = useCallback(
    (r: number, c: number) => {
      if (!cutMark) return false;
      const q = normSel(cutMark);
      return r >= q.r0 && r <= q.r1 && c >= q.c0 && c <= q.c1;
    },
    [cutMark],
  );

  const recordAt = useCallback((r: number) => rows[r], [rows]);
  const fieldAt = useCallback((c: number) => cols[c], [cols]);

  const cellInput = useCallback(
    (r: number, c: number, text: string): WriteCellInput | null => {
      const record = recordAt(r);
      const field = fieldAt(c);
      if (!record || !field) return null;
      return { record: { id: record.id, version: record.version, state: record.state, allowed_actions: record.allowed_actions ?? [], data: record.data }, field: toWriteField(field), text };
    },
    [recordAt, fieldAt],
  );

  const applyOutcome = useCallback(
    (outcome: WriteCellsOutcome) => {
      if (outcome.status === 'over_limit') {
        notify(t('gridEdit.over_limit', { attempted: outcome.attempted, max: outcome.maxCells }), 'err');
        return;
      }
      // needs_confirm never reaches here: runCells intercepts it and wires the pending confirm first.
      setNote({ done: outcome.result.done, skipped: outcome.result.skipped });
      if (outcome.result.done > 0 || outcome.result.skipped.length > 0) {
        notify(t('gridEdit.done', { done: outcome.result.done, skipped: outcome.result.skipped.length }), outcome.result.done > 0 ? 'ok' : 'err');
      }
    },
    [notify, t],
  );

  const runCells = useCallback(
    async (cells: WriteCellInput[], opts?: { confirmed?: boolean }): Promise<WriteCellsOutcome | null> => {
      if (!cells.length) return null;
      setBusy(true);
      const ctl = new AbortController();
      abortRef.current = ctl;
      try {
        const outcome = await write.run(cells, { confirmed: opts?.confirmed, signal: ctl.signal });
        // The confirm step re-runs through the same kernel; wire the pending confirm to it.
        if (outcome.status === 'needs_confirm') {
          setPending({
            affected: outcome.affected,
            wouldSkip: outcome.wouldSkip,
            skippedPreview: outcome.skippedPreview,
            run: () => {
              setPending(null);
              void runCells(cells, { confirmed: true });
            },
          });
          return outcome;
        }
        setPending(null);
        applyOutcome(outcome);
        return outcome;
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [write, applyOutcome],
  );

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  /** Fill down (Ctrl+D): the top cell of each selected column, copied down through pastedValue. */
  const fillDown = useCallback(async () => {
    if (!enabled || !rect) return;
    const cells: WriteCellInput[] = [];
    for (let c = rect.c0; c <= rect.c1; c++) {
      const top = cellText(rows[rect.r0]!, cols[c]!);
      for (let r = rect.r0 + 1; r <= rect.r1; r++) {
        const input = cellInput(r, c, top);
        if (input) cells.push(input);
      }
    }
    await runCells(cells);
  }, [enabled, rect, rows, cols, cellText, cellInput, runCells]);

  /** Fill the selection with the series of its first two rows (drag handle / Fill button). */
  const fillSeries = useCallback(async () => {
    if (!enabled || !rect || rect.r1 === rect.r0) return;
    const cells: WriteCellInput[] = [];
    for (let c = rect.c0; c <= rect.c1; c++) {
      const field = cols[c]!;
      const anchors = [cellText(rows[rect.r0]!, field), cellText(rows[rect.r0 + 1]!, field)];
      const values = fillColumn(anchors, rect.r1 - rect.r0 - 1, toWriteField(field), fillPattern, i18n.language);
      values.forEach((text, i) => {
        const input = cellInput(rect.r0 + 2 + i, c, text);
        if (input) cells.push(input);
      });
    }
    await runCells(cells);
  }, [enabled, rect, rows, cols, cellText, cellInput, runCells, fillPattern, i18n.language]);

  /** Ctrl+Enter: fill the range with the value of the anchor cell (the edited value, as stored). */
  const fillAnchor = useCallback(async () => {
    if (!enabled || !rect) return;
    const anchorRecord = rows[rect.r0]!;
    const anchorField = cols[rect.c0]!;
    const value = anchorRecord.data[anchorField.code] ?? null;
    const cells: WriteCellInput[] = [];
    for (const { r, c } of rectCells(rect.r0, rect.r1, rect.c0, rect.c1)) {
      const record = rows[r]!;
      const field = cols[c]!;
      cells.push({
        record: { id: record.id, version: record.version, state: record.state, allowed_actions: record.allowed_actions ?? [], data: record.data },
        field: toWriteField(field),
        text: '',
        value,
      });
    }
    // The anchor itself already holds the value; writeCells skips it as 'unchanged'.
    await runCells(cells);
  }, [enabled, rect, rows, cols, runCells]);

  /** Ctrl+X: copy the range as TSV, then clear it — one bulk operation, one undo. */
  const cut = useCallback(async () => {
    if (!enabled || !rect) return;
    const lines: string[][] = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      const line: string[] = [];
      for (let c = rect.c0; c <= rect.c1; c++) line.push(cellText(rows[r]!, cols[c]!));
      lines.push(line);
    }
    const ok = await copyText(toTsv(lines));
    if (!ok) {
      notify(t('range.cut_copy_failed'), 'err');
      return;
    }
    const cells: WriteCellInput[] = [];
    for (const { r, c } of rectCells(rect.r0, rect.r1, rect.c0, rect.c1)) {
      const record = rows[r]!;
      const field = cols[c]!;
      cells.push({
        record: { id: record.id, version: record.version, state: record.state, allowed_actions: record.allowed_actions ?? [], data: record.data },
        field: toWriteField(field),
        text: '',
        value: clearValueFor(toWriteField(field), clear),
      });
    }
    const outcome = await runCells(cells);
    if (outcome?.status === 'done' && outcome.result.done > 0) {
      setCutMark(sel);
      notify(t('range.cut_done', { done: outcome.result.done }), 'ok');
    }
  }, [enabled, rect, rows, cols, cellText, clear, runCells, notify, t, sel]);

  const undo = useCallback(async () => {
    const res = await write.undo();
    if (res) {
      setNote(null);
      notify(t('gridEdit.undo_done'), 'ok');
    }
    return res;
  }, [write, notify, t]);

  const clearSelection = useCallback(() => {
    setSel(null);
    setCutMark(null);
    setDrag(null);
  }, []);

  const focusCell = useCallback((r: number, c: number) => {
    const el = document.querySelector<HTMLElement>(`[data-range-cell="${r}:${c}"]`);
    el?.focus();
  }, []);

  const onCellClick = useCallback(
    (e: MouseEvent, r: number, c: number) => {
      if (!enabled) return;
      if (e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        const anchor = anchorRef.current ?? { r, c };
        setSel({ a: anchor, b: { r, c } });
        setNote(null);
        return;
      }
      anchorRef.current = { r, c };
    },
    [enabled],
  );

  const onCellKeyDown = useCallback(
    (e: KeyboardEvent, r: number, c: number) => {
      if (!enabled) return;
      // Keys typed inside the inline editor belong to the editor, never to the range grid.
      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key.toLowerCase() === 'd')) {
        e.preventDefault();
        e.stopPropagation();
        void fillDown();
        return;
      }
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void fillAnchor();
        return;
      }
      if (mod && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        e.stopPropagation();
        void cut();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        clearSelection();
        return;
      }
      if (e.key.startsWith('Arrow')) {
        const dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        const dc = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        const nr = Math.max(0, Math.min(rows.length - 1, r + dr));
        const nc = Math.max(0, Math.min(cols.length - 1, c + dc));
        if (nr === r && nc === c) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey && sel) {
          setSel({ a: sel.a, b: { r: nr, c: nc } });
        } else if (e.shiftKey) {
          anchorRef.current = { r, c };
          setSel({ a: { r, c }, b: { r: nr, c: nc } });
        }
        focusCell(nr, nc);
      }
    },
    [enabled, rows.length, cols.length, sel, fillDown, fillAnchor, cut, clearSelection, focusCell],
  );

  // Fill-handle drag: the pointer listeners are attached by startFillDrag
  // and removed on pointerup, so a drag cannot outlive its gesture. The
  // handlers close over the selection as it was when the drag began.
  const startFillDrag = useCallback(
    (e: PointerEvent, r: number, c: number) => {
      if (!enabled || !rect || r !== rect.r1 || c !== rect.c1) return;
      e.preventDefault();
      e.stopPropagation();
      const start = { ...rect };
      const lang = i18n.language;
      const cellAt = (r0: number, c0: number) => {
        const input = cellInput(r0, c0, '');
        return input;
      };
      const move = (ev: globalThis.PointerEvent) => {
        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-range-cell]');
        if (!el) return;
        const [tr, tc] = el.dataset.rangeCell!.split(':').map(Number) as [number, number];
        const dr = tr - start.r1;
        const dc = tc - start.c1;
        if (dr <= 0 && dc <= 0) {
          setDrag(null);
          return;
        }
        if (dr >= dc) {
          const field = cols[start.c0]!;
          const anchors = [cellText(rows[start.r0]!, field)];
          if (start.r1 > start.r0) anchors.push(cellText(rows[start.r0 + 1]!, field));
          setDrag({ to: { r: tr, c: tc }, dir: 'down', sample: fillColumn(anchors, Math.min(dr, 5), toWriteField(field), fillPattern, lang) });
        } else {
          const sample: string[] = [];
          for (let cc = start.c1 + 1; cc <= Math.min(tc, start.c1 + 5); cc++) sample.push(cellText(rows[start.r0]!, cols[start.c0]!));
          setDrag({ to: { r: tr, c: tc }, dir: 'right', sample });
        }
      };
      const up = (ev: globalThis.PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        setDrag(null);
        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-range-cell]');
        if (!el) return;
        const [tr, tc] = el.dataset.rangeCell!.split(':').map(Number) as [number, number];
        const dr = tr - start.r1;
        const dc = tc - start.c1;
        if (dr <= 0 && dc <= 0) return;
        void (async () => {
          if (dr >= dc) {
            // Down: each column fills its series below the selection.
            const cells: WriteCellInput[] = [];
            for (let cc = start.c0; cc <= start.c1; cc++) {
              const field = cols[cc]!;
              const anchors = [cellText(rows[start.r0]!, field)];
              if (start.r1 > start.r0) anchors.push(cellText(rows[start.r0 + 1]!, field));
              const values = fillColumn(anchors, dr, toWriteField(field), fillPattern, lang);
              values.forEach((text, i) => {
                const input = cellAt(start.r1 + 1 + i, cc);
                if (input) cells.push({ ...input, text });
              });
            }
            await runCells(cells);
          } else {
            // Right: the anchor column's texts, copied into the dragged columns (parsed per target field).
            const cells: WriteCellInput[] = [];
            for (let rr = start.r0; rr <= start.r1; rr++) {
              const text = cellText(rows[rr]!, cols[start.c0]!);
              for (let cc = start.c1 + 1; cc <= tc; cc++) {
                const input = cellAt(rr, cc);
                if (input) cells.push({ ...input, text });
              }
            }
            await runCells(cells);
          }
        })();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [enabled, rect, rows, cols, cellText, cellInput, runCells, fillPattern, i18n.language],
  );

  return {
    enabled,
    sel,
    rect,
    cutMark,
    note,
    pending,
    drag,
    busy,
    progress: write.progress,
    canUndo: write.canUndo,
    maxCells: write.maxCells,
    colIndex,
    isSelected,
    isEndCell,
    isCutMarked,
    onCellClick,
    onCellKeyDown,
    startFillDrag,
    fillDown,
    fillSeries,
    fillAnchor,
    cut,
    undo,
    cancel,
    clearSelection,
    dismissNote: () => setNote(null),
    dismissPending: () => setPending(null),
  };
}

export type UseRangeGrid = ReturnType<typeof useRangeGrid>;
