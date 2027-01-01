import { Fragment, useEffect, useMemo, useState, type ClipboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import type { ColDef } from '@/lib/tablePrefs';
import { LayoutPanel } from '@/components/LayoutPanel';
import { ColumnMenu, HeaderRow, pin, rowPad, totalWidth, tracks, useTablePrefs } from './TableKit';
import { displayAttrs, ExportCsvButton, ROWNO_COL, ROWNO_ID, RowNo, SearchBox, TableCount, TableToolbar, type TableNoun } from './TableStandard';
import { computeTotal, fmtTotal, type TotalFn } from '@/lib/columnTotals';
import { toTsv } from '@/lib/rangeClip';
import { useVirtualRows } from './useVirtual';

/**
 * The table standard for the small tables of a detail page (the tabs of the site page, and any table with a few dozen rows that is read from one
 * request): the same toolbar as every site-data screen (search, count, columns, export of the view), the same header row (reorder,
 * resize, hide) and the same row look, all kept per user and screen like the big tables. Saved views and the + Filter tree
 * are not part of it: a table of one site has a search and, where it needs one, its own quick filters in the `extra` slot.
 *
 * K-1: the register grid is unified on this table (RegisterGrid is an adapter over it). The options below are what the grid
 * brings and what the small tables gain from the unification; every one is opt-in, so a screen that passes none of them
 * renders exactly as before:
 * - `totals`: a totals footer over the shown rows (a column totals when it has `total` and `num`).
 * - `rowNumber`: the frozen `#` column (ROWNO_COL), 1..n in the current sort and filter, as the list views already draw it.
 * - `virtual`: long lists render only the rows near the viewport (useVirtualRows); the root is the scroller then.
 * - `range`: shift-click selects a rectangle of cells; Ctrl/Cmd+C copies it as TSV (Excel paste), `onCopyRange` sees the text.
 * - `groupBy`: client-side grouping over the shown rows (fully loaded tables only): a collapsible header per group with its
 *   count and its subtotals; the collapsed groups persist per screen on this device. Server-side grouping of the register
 *   grid (records/groups) plugs into the same rendering when it lands; it is not duplicated here.
 * - `canEdit` / `editing` / `onStartEdit` / `renderEditor`: inline cell edit, the same shape as the register grid had.
 * Sorting stays where it is today: the server sort of the list (StandardTable has no sort of its own); filtering is the
 * search, the + Filter tree and the screen's quick filters.
 */
export type StdCol<T> = {
  id: string;
  /** header text, also the CSV head */
  label: string;
  w: number;
  min?: number;
  max?: number;
  pinned?: boolean;
  /** hidden until the person turns it on in the column menu */
  off?: boolean;
  cell: (r: T) => ReactNode;
  /** plain text of the cell: searched and exported */
  text: (r: T) => string;
  /** the cell is not exported or searched (a button column) */
  action?: boolean;
  /** the cell holds several lines (chips, details): it is not cut to one line */
  multi?: boolean;
  /** the numeric value of the cell, for the totals footer and the group subtotals (needs `total` to show) */
  num?: (r: T) => number | null | undefined;
  /** the summary of the column in the totals footer and in a group header (sum, avg, count, min, max) */
  total?: TotalFn;
};

export type StdGroup<T> = {
  /** the group of a row (the shown text of the group value) */
  key: (r: T) => string;
  /** the header text of a group (the key by default) */
  label?: (v: string) => string;
};

type CellPos = { ri: number; ci: number };

export function StandardTable<T>({ screen, testid, cols, rows, rowId, rowTestId, rowAttrs, views, filter, rowExpand, headTestId, noun = 'items', loading, error, onRetry, empty, onOpen, activeId, extra, primary, more, exportName, query, onQuery, searchTestId, hasMore, onMore, loadingMore, total, children, totals, rowNumber, rowNoCell, virtual, range, onCopyRange, groupBy, canEdit, editing, onStartEdit, renderEditor }: {
  screen: string;
  testid: string;
  cols: StdCol<T>[];
  rows: T[];
  rowId: (r: T) => string;
  rowTestId?: (r: T) => string;
  rowAttrs?: (r: T) => Record<string, string | undefined>;
  noun?: TableNoun;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  empty?: string;
  onOpen?: (r: T) => void;
  activeId?: string | null;
  /** quick filters of the screen, placed with the search */
  extra?: ReactNode;
  /** saved views of the screen (P9: the warehouse tabs keep theirs), first in the toolbar */
  views?: ReactNode;
  /** the + Filter tree of the screen, where it has one */
  filter?: ReactNode;
  /** a test id for the header cell of a column */
  headTestId?: (id: string) => string | undefined;
  /** a panel opened in place under a row (an inline edit); null for the rows that have none */
  rowExpand?: (r: T) => ReactNode;
  primary?: ReactNode;
  more?: ReactNode;
  exportName: string;
  /** a search the server applies (the screen owns the text): no client-side filtering then */
  query?: string;
  onQuery?: (v: string) => void;
  searchTestId?: string;
  hasMore?: boolean;
  onMore?: () => void;
  loadingMore?: boolean;
  /** the server total when only a page is loaded */
  total?: number;
  /** content under the toolbar (summaries) */
  children?: ReactNode;
  /** a totals footer over the shown rows (columns with `total` and `num`) */
  totals?: boolean;
  /** the frozen `#` column, 1..n in the current sort and filter */
  rowNumber?: boolean;
  /** the content of the `#` cell (the number by default; the register grid adds its evidence dot here) */
  rowNoCell?: (r: T, n: number) => ReactNode;
  /** window the rows: only the rows near the viewport render (long lists). Off with grouping. */
  virtual?: boolean;
  /** shift-click selects a rectangle of cells; Ctrl/Cmd+C copies it as TSV */
  range?: boolean;
  /** the TSV of a copied range (the clipboard write is best-effort) */
  onCopyRange?: (tsv: string) => void;
  /** client-side grouping over the shown rows (fully loaded tables only) */
  groupBy?: StdGroup<T>;
  /** inline edit: true when the cell takes an editor (the record allows edit and the field is a simple type) */
  canEdit?: (columnId: string, r: T) => boolean;
  editing?: { id: string; col: string } | null;
  onStartEdit?: (id: string, col: string) => void;
  renderEditor?: (columnId: string, r: T) => ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [own, setOwn] = useState('');
  const server = onQuery !== undefined;
  const q = server ? query ?? '' : own;
  const setQ = server ? onQuery : setOwn;
  const needle = server ? '' : q.trim().toLowerCase();
  const shown = useMemo(() => (needle ? rows.filter((r) => cols.some((c) => !c.action && c.text(r).toLowerCase().includes(needle))) : rows), [rows, cols, needle]);
  // the row number of a row: its 1-based place in the shown rows (the same place after "Load more", and inside a virtual window)
  const idxOf = useMemo(() => new Map(shown.map((r, i) => [rowId(r), i])), [shown, rowId]);
  const numOf = (r: T) => (idxOf.get(rowId(r)) ?? 0) + 1;
  // the frozen `#` column (ROWNO_COL, as the list views draw it): its number follows the shown rows, so it is built here, not in the defs
  const allCols: StdCol<T>[] = useMemo(() => (rowNumber ? [{
    id: ROWNO_ID, label: t('tstd.rowno'), w: ROWNO_COL.w, min: ROWNO_COL.min, max: ROWNO_COL.max, pinned: true,
    cell: (r: T) => rowNoCell?.(r, numOf(r)) ?? <RowNo n={numOf(r)} />,
    text: (r: T) => String(numOf(r)),
  } as StdCol<T>, ...cols] : cols), [rowNumber, cols, idxOf, rowNoCell, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const defs: ColDef[] = useMemo(() => allCols.map((c) => ({ id: c.id, w: c.w, min: c.min, max: c.max, pinned: c.pinned, off: c.off })), [allCols]);
  const tbl = useTablePrefs(screen, defs);
  const byId = useMemo(() => new Map(allCols.map((c) => [c.id, c])), [allCols]);
  const label = (id: string) => byId.get(id)?.label ?? id;
  /** the first data column (the label of a group header and of the totals footer sits here, not in the `#` column) */
  const labelCi = useMemo(() => Math.max(0, tbl.cols.findIndex((c) => c.id !== ROWNO_ID)), [tbl.cols]);
  const exportCols = tbl.cols.map((c) => byId.get(c.id)).filter((c): c is StdCol<T> => !!c && !c.action);
  const totalCols = useMemo(() => allCols.filter((c) => c.total && c.num), [allCols]);
  const totalsOn = !!totals && totalCols.length > 0 && shown.length > 0;
  const totalOf = (rs: readonly T[], c: StdCol<T>) => computeTotal(rs.map((r) => c.num!(r)), c.total!);
  const fmt = (n: number | null) => fmtTotal(n, i18n.language);

  // grouping: the groups of the shown rows, in first-appearance order; collapsed groups persist per screen on this device
  const groups = useMemo(() => {
    if (!groupBy) return null;
    const out: { key: string; rows: T[] }[] = [];
    const at = new Map<string, number>();
    for (const r of shown) {
      const k = groupBy.key(r);
      const i = at.get(k);
      if (i === undefined) { at.set(k, out.length); out.push({ key: k, rows: [r] }); }
      else out[i]!.rows.push(r);
    }
    return out;
  }, [groupBy, shown]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try { const raw = localStorage.getItem(`std-group:${screen}`); return new Set(raw ? (JSON.parse(raw) as string[]) : []); } catch { return new Set(); }
  });
  useEffect(() => { try { localStorage.setItem(`std-group:${screen}`, JSON.stringify([...collapsed])); } catch { /* storage blocked: collapse still works for the visit */ } }, [collapsed, screen]);
  const toggleGroup = (k: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  // virtual rows: only the rows near the viewport render (grouping renders every row: its groups are the whole list)
  const useVr = !!virtual && !groupBy;
  const vr = useVirtualRows(useVr ? shown.length : 0);
  const visible = useVr && vr.on ? shown.slice(vr.start, vr.end) : shown;

  // range selection: a rectangle of cells (row index in the shown rows, visible column index)
  const [anchor, setAnchor] = useState<CellPos | null>(null);
  const [focus, setFocus] = useState<CellPos | null>(null);
  const sel = anchor && focus ? { r0: Math.min(anchor.ri, focus.ri), r1: Math.max(anchor.ri, focus.ri), c0: Math.min(anchor.ci, focus.ci), c1: Math.max(anchor.ci, focus.ci) } : null;
  const selCount = sel ? (sel.r1 - sel.r0 + 1) * (sel.c1 - sel.c0 + 1) : 0;
  const isSel = (ri: number, ci: number) => !!sel && ri >= sel.r0 && ri <= sel.r1 && ci >= sel.c0 && ci <= sel.c1;
  const cellClick = (ri: number, ci: number, shift: boolean) => {
    if (!range) return;
    if (shift && anchor) setFocus({ ri, ci });
    else { setAnchor({ ri, ci }); setFocus({ ri, ci }); }
  };
  const copyRange = (e: ClipboardEvent<HTMLElement>) => {
    if (!range || !sel) return;
    const text = toTsv(shown.slice(sel.r0, sel.r1 + 1).map((r) => tbl.cols.slice(sel.c0, sel.c1 + 1).map((c) => byId.get(c.id)?.text(r) ?? '')));
    e.preventDefault();
    void navigator.clipboard?.writeText(text).catch((err: unknown) => { console.warn('[p1] StandardTable.tsx operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    onCopyRange?.(text);
  };

  const bar = (
    <TableToolbar testid={`${testid}-toolbar`} kind="grid"
      views={views}
      filter={filter}
      search={<SearchBox value={q} onChange={setQ} testid={searchTestId ?? `${testid}-search`} placeholder={t('tstd.search_table')} />}
      extra={extra}
      count={<TableCount testid={`${testid}-count`} noun={noun} total={total ?? rows.length} filtered={needle ? shown.length : total ?? rows.length} active={!!q.trim()} selected={selCount} onClear={() => setQ('')} />}
      primary={primary}
      layout={<LayoutPanel testid={`${testid}-layout`} table={tbl} />}
      columns={<ColumnMenu density={false} api={tbl} label={label} />}
      exporter={<ExportCsvButton testid={`${testid}-export`} name={exportName} head={exportCols.map((c) => c.label)} rows={() => shown.map((r) => exportCols.map((c) => c.text(r)))} />}
      more={more} />
  );
  if (error) return <>{bar}<ErrorState onRetry={onRetry} /></>;
  if (loading) return <>{bar}<LoadingSkeleton /></>;

  const rowEl = (r: T) => {
    const id = rowId(r), on = id === activeId;
    const ri = idxOf.get(id) ?? 0;
    return (
      <Fragment key={id}>
        <div role="row" tabIndex={onOpen ? 0 : undefined} data-testid={rowTestId ? rowTestId(r) : `${testid}-row-${id}`} aria-selected={onOpen ? on : undefined} {...rowAttrs?.(r)}
          onClick={onOpen && !range ? () => onOpen(r) : undefined}
          onDoubleClick={onOpen && range ? () => onOpen(r) : undefined}
          onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } : undefined}
          style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false) }}
          className={`grid items-start border-b border-line text-sm ${rowPad(tbl.density)} ${onOpen ? 'cursor-pointer' : ''} ${on ? 'bg-accentSoft' : 'bg-card hover:bg-hover'}`}>
          {tbl.cols.map((c, ci) => {
            const p = pin(c, false);
            const col = byId.get(c.id);
            const ed = editing?.id === id && editing.col === c.id;
            const editable = !!onStartEdit && !ed && !!canEdit?.(c.id, r);
            return (
              <div key={c.id} role="cell" data-col={c.id} data-editable={editable || undefined}
                onClick={range ? (e) => { e.stopPropagation(); cellClick(ri, ci, e.shiftKey); } : editable ? (e) => { e.stopPropagation(); onStartEdit?.(id, c.id); } : undefined}
                className={`min-w-0 px-2 ${col?.multi ? 'py-1' : 'truncate'} ${p.className} ${isSel(ri, ci) ? 'bg-accentSoft' : ''} ${editable ? 'cursor-text' : ''}`} style={p.style}>
                {ed && renderEditor ? renderEditor(c.id, r) : col?.cell(r)}
              </div>
            );
          })}
        </div>
        {rowExpand?.(r)}
      </Fragment>
    );
  };

  const groupEl = (g: { key: string; rows: T[] }) => {
    const shut = collapsed.has(g.key);
    const glabel = groupBy!.label?.(g.key) ?? g.key;
    return (
      <Fragment key={`grp:${g.key}`}>
        <div role="row" data-testid={`${testid}-group-${g.key}`} aria-expanded={!shut}
          className="grid items-center border-b border-line bg-card2 text-sm font-semibold"
          style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false) }}>
          {tbl.cols.map((c, ci) => {
            const p = pin(c, false);
            const col = byId.get(c.id);
            if (ci === labelCi) {
              return (
                <div key={c.id} role="cell" data-col={c.id} className={`flex min-w-0 items-center gap-1 px-2 py-1.5 ${p.className}`} style={p.style}>
                  <button type="button" className="btn px-1 py-0.5" data-testid={`${testid}-group-toggle-${g.key}`}
                    aria-label={t(shut ? 'tstd.group_expand' : 'tstd.group_collapse', { label: glabel })} onClick={() => toggleGroup(g.key)}>
                    {shut ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                  <span className="truncate">{glabel}</span>
                  <span className="shrink-0 text-xs font-normal text-mute" data-testid={`${testid}-group-count-${g.key}`}>{g.rows.length}</span>
                </div>
              );
            }
            const sub = col?.total && col.num ? fmt(totalOf(g.rows, col)) : '';
            return <div key={c.id} role="cell" data-col={c.id} data-testid={sub ? `${testid}-group-total-${g.key}-${c.id}` : undefined} className={`min-w-0 truncate px-2 py-1.5 text-end tabular-nums ${p.className}`} style={p.style}>{sub}</div>;
          })}
        </div>
        {!shut && g.rows.map((r) => rowEl(r))}
      </Fragment>
    );
  };

  const totalsEl = totalsOn ? (
    <div role="row" data-testid={`${testid}-totals`} className="grid items-center border-t-2 border-line bg-card2 text-sm font-semibold"
      style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false) }}>
      {tbl.cols.map((c, ci) => {
        const p = pin(c, false);
        const col = byId.get(c.id);
        const v = col?.total && col.num ? fmt(totalOf(shown, col)) : '';
        return (
          <div key={c.id} role="cell" data-col={c.id} data-testid={v ? `${testid}-total-${c.id}` : undefined} className={`min-w-0 truncate px-2 py-1.5 ${ci === labelCi ? '' : 'text-end tabular-nums'} ${p.className}`} style={p.style}>
            {ci === labelCi ? t('tstd.total') : v}
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <div data-testid={testid} onCopy={copyRange}
      onScroll={useVr ? vr.onScroll : undefined}
      className={useVr ? 'max-h-[calc(100vh-18rem)] min-h-40 overflow-auto' : undefined}>
      {bar}
      {children}
      <div className="card overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" role="table" tabIndex={0} aria-label={testid} {...displayAttrs(tbl.display)}>
        <HeaderRow api={tbl} label={label} testid={`${testid}-head`} colTestId={headTestId} />
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {useVr && vr.on && vr.padTop > 0 && <div aria-hidden="true" data-testid={`${testid}-pad-top`} style={{ height: vr.padTop }} />}
          {groups ? groups.map((g) => groupEl(g)) : visible.map((r) => rowEl(r))}
          {useVr && vr.on && vr.padBottom > 0 && <div aria-hidden="true" data-testid={`${testid}-pad-bottom`} style={{ height: vr.padBottom }} />}
        </div>
        {totalsEl}
      </div>
      {!shown.length && <EmptyState title={empty ?? t('tstd.empty')} testid={`${testid}-empty`} />}
      {hasMore && <div className="mt-3 text-center"><button className="btn" data-testid={`${testid}-more`} disabled={loadingMore} onClick={onMore}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
