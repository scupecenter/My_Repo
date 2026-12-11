import type { ReactNode } from 'react';
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterRecord } from '@/api/types';
import { EvidenceDot } from './EvidenceDot';
import { useVirtualRows } from './useVirtual';
import { WideTotalCell } from './WideTable';
import { useExtra } from '@/lib/uiExtras';
import { toTsv } from '@/lib/rangeClip';
import { fmtTotal } from '@/lib/columnTotals';
import { inRect, moveFocus, rectOf, selectionSummary, type CellPos } from '@/lib/gridSelection';
import { planCut, planFillDown, planFillSelection, type FillColumn } from '@/lib/gridFill';

export interface GridColumn { id: string; label: string; type?: string; required?: boolean; readOnly?: boolean }

/** One cell a range write changes: the record, the column id (`f:<code>` for a field) and the value (null clears it). */
export interface GridWriteCell { rowId: string; col: string; value: string | null }
export type GridWriteKind = 'fill_down' | 'fill_selection' | 'cut';

/**
 * The Grid view of a register list (F16), phase 2 (C3-6): the records the list already loaded, one row each, one column per shown field, in a table with a
 * sticky header and first column. It reads the same records as the Vertical list, so it adds no store and no request; a click or Enter opens
 * the record drawer like the list does. A cell that canEdit takes an inline editor on click (the save goes through the record update).
 *
 * Phase 2 reuses every list feature in the grid instead of rebuilding them (the Site Master grid's N-054 range model):
 * click / shift-click selects a rectangle of the loaded rows; Ctrl+C copies it as TSV; Ctrl+D fills it down from the top row (a number or date
 * sequence continues); Ctrl+Enter fills it with the anchor cell; Ctrl+X cuts it (copy, then clear); arrows move the focused cell, Shift+arrows
 * extend the selection, F2 edits, Enter opens, Escape clears the selection. Every filled or cut cell goes through the one-record PATCH path
 * (the caller's onWriteCells), so validation, version and audit stay exactly as for a hand edit; a cell that cannot be written is refused and
 * counted, never written. The totals row (the `totals_row` device switch) and the status bar below the grid cover the loaded rows only, and the
 * live region announces the selection that way. On a narrow screen the page falls back to the list (Register.tsx).
 */
export function RegisterGrid({ columns, rows, cell, onOpen, canEdit, editing, onStartEdit, renderEditor, onFocusCell, cellText, rangeEdit = false, onWriteCells, totalsStoreKey, testid = 'register-grid' }: {
  columns: GridColumn[];
  rows: RegisterRecord[];
  cell: (columnId: string, r: RegisterRecord) => ReactNode;
  onOpen: (id: string) => void;
  /** C3-5: the cell the user last focused, so a paste knows where its block starts (row 0, first column until then). */
  onFocusCell?: (id: string, col: string) => void;
  /** Inline edit: true when the cell takes an editor (the record allows edit and the field is a simple type). */
  canEdit?: (columnId: string, r: RegisterRecord) => boolean;
  editing?: { id: string; col: string } | null;
  onStartEdit?: (id: string, col: string) => void;
  renderEditor?: (columnId: string, r: RegisterRecord) => ReactNode;
  /** The clipboard text of a cell (the stored value); the grid falls back to an empty cell when it is not given. */
  cellText?: (columnId: string, r: RegisterRecord) => string;
  /** Display option `rangeedit`: copy, fill and cut of a range. Off = the grid is read-only navigation. */
  rangeEdit?: boolean;
  /** Write the cells of a fill or cut, one PATCH per record, and report what landed; the caller owns undo and the bulk-operation row. */
  onWriteCells?: (cells: GridWriteCell[], kind: GridWriteKind) => Promise<{ done: number; skipped: number }>;
  /** The per-column totals-function key (one per register); the totals row persists each person's choice on the device. */
  totalsStoreKey?: string;
  testid?: string;
}) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.language === 'ar';
  const vr = useVirtualRows(rows.length);   // N-022: a long register renders only the rows near the viewport
  const showTotals = useExtra('totals_row');
  const [sel, setSel] = useState<{ a: CellPos; b: CellPos } | null>(null);
  const [focus, setFocus] = useState<CellPos | null>(null);
  const [rangeNote, setRangeNote] = useState<{ done: number; skipped: number } | null>(null);
  const [rangeBusy, setRangeBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef(new Map<string, HTMLTableCellElement>());

  const rect = sel ? rectOf(sel.a, sel.b) : null;
  const textAt = (r: number, c: number): string => {
    const row = rows[r];
    const col = columns[c];
    if (!row || !col) return '';
    return cellText ? cellText(col.id, row) : '';
  };
  const rectValues = (): string[][] => {
    if (!rect) return [];
    const out: string[][] = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      const line: string[] = [];
      for (let c = rect.c0; c <= rect.c1; c++) line.push(textAt(r, c));
      out.push(line);
    }
    return out;
  };
  const rectColumns = (): (FillColumn | undefined)[] => {
    if (!rect) return [];
    return columns.slice(rect.c0, rect.c1 + 1).map((col) => {
      if (!col.id.startsWith('f:')) return undefined;
      return { type: col.type, required: col.required, readOnly: col.readOnly, locked: false };
    });
  };
  const summary = rect ? selectionSummary(rectValues()) : null;

  // The focused cell takes DOM focus (roving tabindex), and the scroller follows it when it leaves the rendered window.
  useEffect(() => {
    if (!focus) return;
    cellRefs.current.get(`${focus.r}:${focus.c}`)?.focus({ preventScroll: true });
    const el = scrollRef.current;
    if (el && vr.on) {
      const top = focus.r * vr.rowH;
      const bottom = top + vr.rowH;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    }
  }, [focus, vr.on, vr.rowH]);

  const focusCell = (pos: CellPos, extend: boolean) => {
    setFocus(pos);
    setSel((cur) => (extend && cur ? { a: cur.a, b: pos } : { a: pos, b: pos }));
    const col = columns[pos.c];
    const row = rows[pos.r];
    if (col && row) onFocusCell?.(row.id, col.id);
  };

  const copyRange = (e: ClipboardEvent<HTMLElement>) => {
    if (!rangeEdit || !rect || editing) return;
    e.clipboardData.setData('text/plain', toTsv(rectValues()));
    e.preventDefault();
  };

  const runRangeWrite = async (kind: GridWriteKind, plan: { cells: { r: number; c: number; value: string | null }[]; refused: { r: number; c: number; reason: string }[] }) => {
    if (!rangeEdit || !rect || !onWriteCells || rangeBusy) return;
    setRangeBusy(true);
    try {
      const writes: GridWriteCell[] = plan.cells.map((cell) => ({
        rowId: rows[rect.r0 + cell.r]!.id,
        col: columns[rect.c0 + cell.c]!.id,
        value: cell.value,
      }));
      const out = await onWriteCells(writes, kind);
      setRangeNote({ done: out.done, skipped: out.skipped + plan.refused.length });
    } finally {
      setRangeBusy(false);
    }
  };
  const fillDown = () => { if (rect) void runRangeWrite('fill_down', planFillDown(rectValues(), rectColumns())); };
  const fillSelection = () => { if (rect) void runRangeWrite('fill_selection', planFillSelection(rectValues(), rectColumns())); };
  const cutRange = async () => {
    if (!rangeEdit || !rect || editing) return;
    // Cut copies first: the clipboard keeps the range, then the cells are cleared.
    try { await navigator.clipboard?.writeText(toTsv(rectValues())); } catch { /* the range note still reports the clear */ }
    await runRangeWrite('cut', planCut(rectValues(), rectColumns()));
  };

  const onGridKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (editing || !rangeEdit) return;
    // A form control inside the grid (the totals-function select) keeps its own keys.
    const target = e.target as HTMLElement | null;
    if (target && ['SELECT', 'INPUT', 'TEXTAREA'].includes(target.tagName)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); fillDown(); return; }
    if (mod && e.key.toLowerCase() === 'x') { e.preventDefault(); void cutRange(); return; }
    if (mod && e.key === 'Enter') { e.preventDefault(); fillSelection(); return; }
    if (!focus) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        focusCell({ r: 0, c: 0 }, false);
      }
      return;
    }
    if (e.key === 'F2') {
      const col = columns[focus.c];
      const row = rows[focus.r];
      if (col && row && canEdit?.(col.id, row)) { e.preventDefault(); onStartEdit?.(row.id, col.id); }
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); const row = rows[focus.r]; if (row) onOpen(row.id); return; }
    if (e.key === 'Escape') { e.preventDefault(); setSel(null); return; }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      focusCell(moveFocus(focus, e.key, rows.length, columns.length, rtl), e.shiftKey);
    }
  };

  const numericCols = columns.filter((c) => c.type === 'number');
  const totals = {
    storeKey: totalsStoreKey ?? 'register-grid',
    numeric: (key: string) => columns.some((c) => c.id === key && c.type === 'number'),
    value: (key: string, row: RegisterRecord) => {
      const code = key.startsWith('f:') ? key.slice(2) : key;
      const v = (row.data as Record<string, unknown>)[code];
      return typeof v === 'number' ? v : null;
    },
  };

  return (
    <div>
      <div ref={scrollRef} className="card relative max-h-[calc(100vh-18rem)] min-h-40 overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-testid={testid} onScroll={vr.onScroll} tabIndex={0} aria-label={t('viewMode.grid')} onCopy={copyRange} onKeyDown={onGridKeyDown}>
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{t('viewMode.grid')}</caption>
          <thead className="sticky top-0 z-10 bg-card">
            <tr>
              <th scope="col" data-col="#" className="whitespace-nowrap border-b border-line px-2 py-2 text-end font-semibold">#</th>
              {columns.map((c, i) => (
                <th key={c.id} scope="col" data-col={c.id} className={`whitespace-nowrap border-b border-line px-2 py-2 text-start font-semibold ${i === 0 ? 'sticky start-0 bg-card' : ''}`}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {vr.padTop > 0 && <tr aria-hidden="true" data-testid={`${testid}-pad-top`} style={{ height: vr.padTop }}><td colSpan={columns.length + 1} className="p-0" /></tr>}
            {rows.slice(vr.start, vr.end).map((r, i) => { const idx = vr.start + i; return (
              <tr key={r.id} style={vr.on ? { height: vr.rowH } : undefined} data-testid={`reg-grid-row-${r.id}`} data-state={r.state} tabIndex={0} className="cursor-pointer border-b border-line hover:bg-hover focus-visible:bg-hover"
                onFocus={(e) => { if (e.target === e.currentTarget) onFocusCell?.(r.id, columns[0]?.id ?? ''); }}
                onClick={(e) => { if (e.shiftKey) return; onOpen(r.id); }}
                onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen(r.id); } }}>
                <td data-testid="reg-grid-no" className="px-2 py-2 text-end tabular-nums text-mute">{idx + 1}<EvidenceDot docs={r.docs} testid={`${testid}-dot-${r.id}`} /></td>
                {columns.map((c, i) => {
                  const on = editing?.id === r.id && editing.col === c.id;
                  const editable = !!onStartEdit && !on && !!canEdit?.(c.id, r);
                  const selected = inRect(rect, idx, i);
                  const isFocus = focus?.r === idx && focus?.c === i;
                  return (
                    <td key={c.id} data-col={c.id} data-editable={editable || undefined} data-selected={selected || undefined}
                      ref={(el) => { if (el) cellRefs.current.set(`${idx}:${i}`, el); else cellRefs.current.delete(`${idx}:${i}`); }}
                      tabIndex={isFocus ? 0 : -1}
                      onMouseDown={(e) => {
                        if (e.button !== 0 || on) return;
                        if (e.shiftKey && sel) setSel({ a: sel.a, b: { r: idx, c: i } });
                        else { setFocus({ r: idx, c: i }); setSel({ a: { r: idx, c: i }, b: { r: idx, c: i } }); }
                      }}
                      onFocus={() => { setFocus({ r: idx, c: i }); onFocusCell?.(r.id, c.id); }}
                      onClick={editable ? (e) => { e.stopPropagation(); onFocusCell?.(r.id, c.id); onStartEdit?.(r.id, c.id); } : () => onFocusCell?.(r.id, c.id)}
                      className={`min-w-0 px-2 py-2 align-middle ${i === 0 ? 'sticky start-0 bg-card' : ''} ${editable ? 'cursor-text' : ''} ${selected ? 'bg-accent/5 ring-1 ring-inset ring-accent' : ''}`}>
                      {on && renderEditor ? renderEditor(c.id, r) : cell(c.id, r)}
                    </td>
                  );
                })}
              </tr>
            ); })}
            {vr.padBottom > 0 && <tr aria-hidden="true" data-testid={`${testid}-pad-bottom`} style={{ height: vr.padBottom }}><td colSpan={columns.length + 1} className="p-0" /></tr>}
          </tbody>
          {showTotals && numericCols.length > 0 && (
            <tfoot>
              <tr data-testid={`${testid}-totals`} className="sticky bottom-0 z-10 bg-card">
                <td className="border-t-2 border-line px-2 py-1 text-end text-xs font-semibold text-mute" title={t('totals.of_rows', { count: rows.length })}>{t('totals.label')}</td>
                {columns.map((c) => (
                  <td key={c.id} className="border-t-2 border-line bg-card px-2 py-1 text-xs">
                    {c.type === 'number' ? <WideTotalCell col={c.id} label={c.label} rows={rows} totals={totals} /> : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mute" data-testid={`${testid}-statusbar`}>
        <span data-testid={`${testid}-loaded`}>{t('registers.grid_loaded', { count: rows.length })}</span>
        {summary && rect ? (
          <>
            <span data-testid={`${testid}-selection`}>
              {t('siteMaster.selection', { count: summary.cells, numbers: summary.numbers, sum: fmtTotal(summary.sum, i18n.language) })}
            </span>
            {rangeEdit && rect.r1 > rect.r0 ? (
              <button type="button" className="btn px-2 py-0 text-xs" data-testid={`${testid}-fill-down`} disabled={rangeBusy} onClick={fillDown}>
                {t('siteMaster.fill_down')}
              </button>
            ) : null}
            {rangeEdit ? (
              <button type="button" className="btn px-2 py-0 text-xs" data-testid={`${testid}-cut`} disabled={rangeBusy} onClick={() => void cutRange()}>
                {t('registers.grid_cut')}
              </button>
            ) : null}
          </>
        ) : null}
        {rangeNote ? (
          <span role="status" data-testid={`${testid}-range-note`}>{t('registers.grid_range_note', { done: rangeNote.done, skipped: rangeNote.skipped })}</span>
        ) : null}
      </div>
      <p aria-live="polite" className="sr-only" data-testid={`${testid}-announce`}>
        {summary && rect
          ? t('registers.grid_selection_announce', { rows: rect.r1 - rect.r0 + 1, cols: rect.c1 - rect.c0 + 1, cells: summary.cells, loaded: rows.length })
          : t('registers.grid_loaded', { count: rows.length })}
      </p>
    </div>
  );
}
