import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterRecord } from '@/api/types';
import { EvidenceDot } from './EvidenceDot';
import { GridContextMenu } from './GridContextMenu';
import { PastePreviewDialog } from './PastePreviewDialog';
import { useVirtualRows } from './useVirtual';
import { parseTsv } from '@/lib/rangeClip';
import {
  convertValue, detectHeaderRow, inAnyRect, matchHeaders, planPaste, previewRequired, rangeCellCount,
  rangesToTsv, rectOf, type CellRect, type HeaderAlias, type HeaderMapping, type PasteField,
  type PastePlan, type PastePlanCell, type PasteSettings, type SavedMapping,
} from '@/lib/pasteHeaders';

export interface GridColumn { id: string; label: string }

/**
 * C3-3: the range tools of the grid view — copy (with headers), multiple ranges, the context menu and a
 * header-matched paste with preview. The page owns the writes: a confirmed paste, fill or cut is handed to
 * `onWriteCells` as planned cells under one bulk_action_id and written through the one-record update path,
 * so validation, locks, version and audit stay exactly as for a hand edit and the server is the final judge.
 */
export interface GridRangeTools {
  fields: PasteField[];
  fieldLabel: (code: string) => string;
  /** The display text of a cell, as copy carries it. */
  cellText: (columnId: string, r: RegisterRecord) => string;
  /** May this record be written at all (edit right and zones)? A locked record is frozen and shown skipped. */
  canEditRecord: (r: RegisterRecord) => boolean;
  onWriteCells: (cells: PastePlanCell[], kind: 'paste_headers' | 'fill_down' | 'cut', skipped: number) => Promise<{ done: number; skipped: number }>;
  savedMapping?: SavedMapping;
  aliases?: HeaderAlias[];
  settings: PasteSettings;
  onSaveMapping?: (mapping: SavedMapping) => void;
}

interface PendingPaste { mapping: HeaderMapping[]; rows: string[][]; plan: PastePlan }

/**
 * The Grid view of a register list (F16): the records the list already loaded, one row each, one column per shown field, in a table with a
 * sticky header and first column. It reads the same records as the Vertical list, so it adds no store and no request; a click or Enter opens
 * the record drawer like the list does. A cell that canEdit takes an inline editor on click (the save goes through the record update).
 * With `rangeTools` (C3-3, the Display rangeedit switch) a click selects instead: Shift extends a range,
 * Ctrl/Cmd+click adds another range, Enter opens, F2 edits, and copy, fill, cut and paste work on the ranges.
 */
export function RegisterGrid({ columns, rows, cell, onOpen, canEdit, editing, onStartEdit, renderEditor, rangeTools, testid = 'register-grid' }: {
  columns: GridColumn[];
  rows: RegisterRecord[];
  cell: (columnId: string, r: RegisterRecord) => ReactNode;
  onOpen: (id: string) => void;
  /** Inline edit: true when the cell takes an editor (the record allows edit and the field is a simple type). */
  canEdit?: (columnId: string, r: RegisterRecord) => boolean;
  editing?: { id: string; col: string } | null;
  onStartEdit?: (id: string, col: string) => void;
  renderEditor?: (columnId: string, r: RegisterRecord) => ReactNode;
  rangeTools?: GridRangeTools;
  testid?: string;
}) {
  const { t } = useTranslation();
  const vr = useVirtualRows(rows.length);   // N-022: a long register renders only the rows near the viewport
  const [rects, setRects] = useState<CellRect[]>([]);
  const [anchor, setAnchor] = useState<{ r: number; c: number } | null>(null);
  const [focus, setFocus] = useState<{ r: number; c: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [pending, setPending] = useState<PendingPaste | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const longPress = useRef<number | undefined>(undefined);
  const tools = rangeTools;
  const selected = rangeCellCount(rects);

  const gridText = () => rows.map((r) => columns.map((c) => tools?.cellText(c.id, r) ?? ''));
  const copy = (withHeaders: boolean) => {
    if (!tools || !rects.length) return;
    const text = rangesToTsv(gridText(), columns.map((c) => c.label), rects, withHeaders);
    void navigator.clipboard?.writeText(text);
    setNote(t(withHeaders ? 'paste.copied_headers' : 'paste.copied', { count: selected, ranges: rects.length }));
  };

  /** Cells a fill-down or a cut would write over the ranges (field columns only; the rest is not writable). */
  const rangeWriteCells = (kind: 'fill_down' | 'cut'): { cells: PastePlanCell[]; skipped: number } => {
    if (!tools) return { cells: [], skipped: 0 };
    const text = gridText();
    const cells: PastePlanCell[] = [];
    let skipped = 0;
    const seen = new Set<string>();
    for (const rect of rects) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        const col = columns[c];
        const field = col?.id.startsWith('f:') ? tools.fields.find((f) => f.code === col.id.slice(2)) : undefined;
        for (let r = rect.r0; r <= rect.r1; r++) {
          if (kind === 'fill_down' && r === rect.r0) continue;
          const record = rows[r];
          if (!record || seen.has(`${r}:${c}`)) continue;
          seen.add(`${r}:${c}`);
          if (!field || field.read_only || field.locked || record.locked || !tools.canEditRecord(record)) { skipped++; continue; }
          if (kind === 'cut') {
            cells.push({ recordIndex: r, recordId: record.id, code: field.code, value: field.type === 'text' ? '' : null, raw: text[r]?.[c] ?? '', sourceIndex: c });
          } else {
            const converted = convertValue(field, text[rect.r0]?.[c] ?? '');
            if (!converted.ok) { skipped++; continue; }
            cells.push({ recordIndex: r, recordId: record.id, code: field.code, value: converted.value, raw: text[rect.r0]?.[c] ?? '', sourceIndex: c });
          }
        }
      }
    }
    return { cells, skipped };
  };

  const writeRange = async (kind: 'fill_down' | 'cut') => {
    if (!tools) return;
    if (kind === 'cut') copy(false);
    const { cells, skipped } = rangeWriteCells(kind);
    if (!cells.length) { setNote(t('paste.nothing_written', { skipped })); return; }
    setBusy(true);
    try {
      const out = await tools.onWriteCells(cells, kind, skipped);
      setNote(t(kind === 'cut' ? 'paste.cut_done' : 'paste.fill_done', { done: out.done, skipped: out.skipped }));
    } finally { setBusy(false); }
  };

  const planFor = (mapping: HeaderMapping[], dataRows: string[][]): PastePlan => planPaste({
    rows: dataRows, mapping, fields: tools?.fields ?? [],
    records: rows.map((r) => ({ id: r.id, locked: !!r.locked, canEdit: !!tools?.canEditRecord(r) })),
    startRow: focus?.r ?? 0,
  });

  const confirmPaste = async (p: PendingPaste, saveMapping: boolean) => {
    if (!tools) return;
    setBusy(true);
    try {
      const out = await tools.onWriteCells(p.plan.cells, 'paste_headers', p.plan.skipped.length);
      if (saveMapping && tools.onSaveMapping) {
        tools.onSaveMapping(Object.fromEntries(p.mapping.map((m) => [m.source, m.target])));
      }
      setNote(t('paste.done', { done: out.done, skipped: out.skipped }));
      setPending(null);
    } finally { setBusy(false); }
  };

  const onPaste = (text: string) => {
    if (!tools || !text.trim()) return;
    const block = parseTsv(text);
    if (!block.length) return;
    const headerRow = detectHeaderRow(block[0]!, tools.fields, {
      aliases: tools.aliases, saved: tools.savedMapping, headerMatching: tools.settings.paste_header_matching,
    });
    let mapping: HeaderMapping[];
    let dataRows: string[][];
    if (headerRow) {
      mapping = matchHeaders(block[0]!, tools.fields, {
        aliases: tools.aliases, saved: tools.savedMapping, headerMatching: tools.settings.paste_header_matching,
      });
      dataRows = block.slice(1);
    } else {
      // No header row: the block lands by position from the focused field column, as a plain range paste.
      const fieldCols = columns.filter((c) => c.id.startsWith('f:'));
      const startCol = Math.max(0, fieldCols.findIndex((c) => c.id === columns[focus?.c ?? 0]?.id));
      mapping = (block[0] ?? []).map((_, i) => {
        const col = fieldCols[startCol + i];
        const field = col ? tools.fields.find((f) => f.code === col.id.slice(2)) : undefined;
        return {
          source: col?.label ?? '', sourceIndex: i,
          target: field && !field.read_only && !field.locked ? field.code : null,
          how: 'manual' as const, score: 1,
          reason: field ? (field.read_only ? 'computed' : field.locked ? 'locked_column' : undefined) : 'no_match',
          refusedTarget: field && (field.read_only || field.locked) ? field.code : undefined,
        };
      });
      dataRows = block;
    }
    const plan = planFor(mapping, dataRows);
    if (plan.tooLarge || previewRequired(plan.cellCount, mapping, tools.settings)) {
      setPending({ mapping, rows: dataRows, plan });
    } else {
      void confirmPaste({ mapping, rows: dataRows, plan }, false);
    }
  };

  const selectCell = (r: number, c: number, e: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => {
    setFocus({ r, c });
    if ((e.ctrlKey || e.metaKey) && rects.length) {
      setRects((prev) => [...prev, rectOf({ r, c }, { r, c })]);
      setAnchor({ r, c });
    } else if (e.shiftKey && anchor) {
      setRects((prev) => [...prev.slice(0, -1), rectOf(anchor, { r, c })]);
    } else {
      setRects([rectOf({ r, c }, { r, c })]);
      setAnchor({ r, c });
    }
  };

  const openMenuAt = (r: number, c: number, x: number, y: number) => {
    if (!inAnyRect(rects, r, c)) selectCell(r, c, {});
    setMenu({ x, y });
  };

  return (
    <div>
      {tools && (
        <div className="mb-2 flex flex-wrap items-center gap-2" data-testid={`${testid}-range-bar`}>
          <button type="button" className="btn btn-sm" data-testid="grid-copy-range" disabled={!rects.length} onClick={() => copy(false)}>{t('gridmenu.copy')}</button>
          <button type="button" className="btn btn-sm" data-testid="grid-copy-headers" disabled={!rects.length} onClick={() => copy(true)}>{t('gridmenu.copy_headers')}</button>
          <span className="text-sm text-mute" data-testid="grid-selection-count" aria-live="polite">
            {rects.length ? t('paste.selection', { count: selected, ranges: rects.length }) : t('paste.selection_none')}
          </span>
          {note && <span className="text-sm" data-testid="grid-range-note" aria-live="polite">{note}</span>}
        </div>
      )}
      <div
        className="card relative max-h-[calc(100vh-18rem)] min-h-40 overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-testid={testid}
        onScroll={vr.onScroll}
        tabIndex={0}
        aria-label={t('viewMode.grid')}
        onPaste={tools ? (e) => {
          const el = e.target instanceof HTMLElement ? e.target : null;
          if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
          e.preventDefault();
          onPaste(e.clipboardData.getData('text'));
        } : undefined}
        onKeyDown={tools ? (e) => {
          const el = e.target instanceof HTMLElement ? e.target : null;
          if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
          const mod = e.ctrlKey || e.metaKey;
          const key = e.key.toLowerCase();
          if (mod && key === 'c') { e.preventDefault(); copy(e.shiftKey); }
          else if (mod && key === 'd') { e.preventDefault(); void writeRange('fill_down'); }
          else if (mod && key === 'x') { e.preventDefault(); void writeRange('cut'); }
          else if (e.key === 'Escape') { setRects([]); setAnchor(null); setMenu(null); }
          else if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && focus) {
            e.preventDefault();
            const cellEl = (e.currentTarget as HTMLElement).querySelector(`[data-cell="${focus.r}:${focus.c}"]`);
            const box = cellEl?.getBoundingClientRect();
            openMenuAt(focus.r, focus.c, box?.left ?? 16, box?.bottom ?? 16);
          } else if (focus && e.key.startsWith('Arrow')) {
            e.preventDefault();
            const rtl = document.documentElement.dir === 'rtl';
            const dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            const dc = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
            const next = {
              r: Math.max(0, Math.min(rows.length - 1, focus.r + dr)),
              c: Math.max(0, Math.min(columns.length - 1, focus.c + dc)),
            };
            selectCell(next.r, next.c, { shiftKey: e.shiftKey, ctrlKey: mod });
          } else if (e.key === 'Enter' && focus && rows[focus.r]) {
            e.preventDefault(); onOpen(rows[focus.r]!.id);
          } else if (e.key === 'F2' && focus && rows[focus.r] && columns[focus.c]) {
            const col = columns[focus.c]!;
            if (canEdit?.(col.id, rows[focus.r]!)) { e.preventDefault(); onStartEdit?.(rows[focus.r]!.id, col.id); }
          }
        } : undefined}
      >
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
                onClick={tools ? undefined : () => onOpen(r.id)}
                onKeyDown={(e) => { if (!tools && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen(r.id); } }}>
                <td data-testid="reg-grid-no" className="px-2 py-2 text-end tabular-nums text-mute">{idx + 1}<EvidenceDot docs={r.docs} testid={`${testid}-dot-${r.id}`} /></td>
                {columns.map((c, ci) => {
                  const on = editing?.id === r.id && editing.col === c.id;
                  const editable = !!onStartEdit && !on && !!canEdit?.(c.id, r);
                  const isSelected = !!tools && inAnyRect(rects, idx, ci);
                  const rangeIndex = tools ? rects.findIndex((x) => idx >= x.r0 && idx <= x.r1 && ci >= x.c0 && ci <= x.c1) : -1;
                  return (
                    <td key={c.id} data-col={c.id} data-cell={`${idx}:${ci}`} data-editable={editable || undefined}
                      data-selected={isSelected || undefined} data-range={rangeIndex >= 0 ? rangeIndex : undefined}
                      aria-selected={tools ? isSelected : undefined}
                      onClick={tools
                        ? (e) => { e.stopPropagation(); selectCell(idx, ci, e); }
                        : editable ? (e) => { e.stopPropagation(); onStartEdit?.(r.id, c.id); } : undefined}
                      onDoubleClick={tools ? () => { if (editable) onStartEdit?.(r.id, c.id); else onOpen(r.id); } : undefined}
                      onContextMenu={tools ? (e) => { e.preventDefault(); openMenuAt(idx, ci, e.clientX, e.clientY); } : undefined}
                      onPointerDown={tools ? (e) => {
                        if (e.pointerType !== 'touch') return;
                        longPress.current = window.setTimeout(() => openMenuAt(idx, ci, e.clientX, e.clientY), 550);
                      } : undefined}
                      onPointerUp={tools ? () => window.clearTimeout(longPress.current) : undefined}
                      onPointerMove={tools ? () => window.clearTimeout(longPress.current) : undefined}
                      className={`min-w-0 px-2 py-2 align-middle ${ci === 0 ? 'sticky start-0 bg-card' : ''} ${editable && !tools ? 'cursor-text' : ''} ${isSelected ? 'bg-accentSoft outline outline-1 outline-accent' : ''}`}>
                      {on && renderEditor ? renderEditor(c.id, r) : cell(c.id, r)}
                    </td>
                  );
                })}
              </tr>
            ); })}
            {vr.padBottom > 0 && <tr aria-hidden="true" data-testid={`${testid}-pad-bottom`} style={{ height: vr.padBottom }}><td colSpan={columns.length + 1} className="p-0" /></tr>}
          </tbody>
        </table>
      </div>
      {tools && menu && (
        <GridContextMenu
          open
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { id: 'copy', label: t('gridmenu.copy'), hint: 'Ctrl+C', disabled: !rects.length, onSelect: () => copy(false) },
            { id: 'copy-headers', label: t('gridmenu.copy_headers'), hint: 'Ctrl+Shift+C', disabled: !rects.length, onSelect: () => copy(true) },
            { id: 'fill-down', label: t('gridmenu.fill_down'), hint: 'Ctrl+D', disabled: !rects.length || busy, onSelect: () => void writeRange('fill_down') },
            { id: 'cut', label: t('gridmenu.cut'), hint: 'Ctrl+X', disabled: !rects.length || busy, onSelect: () => void writeRange('cut') },
          ]}
        />
      )}
      {tools && pending && (
        <PastePreviewDialog
          open
          mapping={pending.mapping}
          fields={tools.fields}
          plan={pending.plan}
          fieldLabel={tools.fieldLabel}
          busy={busy}
          onCancel={() => setPending(null)}
          onMappingChange={(sourceIndex, target) => {
            const mapping = pending.mapping.map((m) => {
              if (m.sourceIndex === sourceIndex) {
                return { ...m, target, how: 'manual' as const, reason: target ? undefined : 'skipped_manual', refusedTarget: undefined };
              }
              if (target && m.target === target) return { ...m, target: null, reason: 'duplicate_target' };
              return m;
            });
            setPending({ ...pending, mapping, plan: planFor(mapping, pending.rows) });
          }}
          onConfirm={(saveMapping) => void confirmPaste(pending, saveMapping)}
        />
      )}
    </div>
  );
}
