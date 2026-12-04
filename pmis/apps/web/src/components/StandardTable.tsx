import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadPref, savePref } from '@/lib/localPref';
import { useUiFeatures } from '@/api/uiFeatures';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import type { ColDef } from '@/lib/tablePrefs';
import { CalendarDays, CalendarRange, Table2 } from 'lucide-react';
import { DatedCalendar, DatedTimeline } from '@/components/DatedViews';
import { LayoutPanel, type ViewOption } from '@/components/LayoutPanel';
import { ColumnMenu, HeaderRow, pin, rowPad, totalWidth, tracks, useTablePrefs } from './TableKit';
import { displayAttrs, ExportCsvButton, SearchBox, TableCount, TableToolbar, type TableNoun } from './TableStandard';

/**
 * The table standard for the small tables of a detail page (the tabs of the site page, and any table with a few dozen rows that is read from one
 * request): the same toolbar as every site-data screen (search, count, columns, export of the view), the same header row (reorder,
 * resize, hide) and the same row look, all kept per user and screen like the big tables. Saved views and the + Filter tree
 * are not part of it: a table of one site has a search and, where it needs one, its own quick filters in the `extra` slot.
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
  /** a number for the group subtotal (TA-2); a column without it shows no sum */
  num?: (r: T) => number | null;
  /** the column can be grouped by: its text is the group name */
  groupable?: boolean;
  /** DS-3: the role of the column in the phone card: the record title, the status, or one of the two key lines */
  card?: 'title' | 'status' | 'line';
};

/** DS-3: below 640px a table is a list of cards (the full table stays one tap away) */
export const NARROW = '(max-width: 639px)';
export function useNarrow(): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;
  const [n, setN] = useState(get);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(NARROW);
    const on = () => setN(m.matches);
    on();
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return n;
}

export function StandardTable<T>({ screen, testid, cols, rows, rowId, rowTestId, rowAttrs, views, filter, rowExpand, headTestId, noun = 'items', loading, error, onRetry, empty, onOpen, activeId, extra, primary, more, exportName, query, onQuery, searchTestId, hasMore, onMore, loadingMore, total, children, dated }: {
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
  /** item 7: a list with one date per row offers the Calendar and Timeline views too (read only; the table stays the default) */
  dated?: { date: (r: T) => string; label: (r: T) => string; late?: (r: T) => boolean };
}) {
  const { t } = useTranslation();
  const [own, setOwn] = useState('');
  const server = onQuery !== undefined;
  const q = server ? query ?? '' : own;
  const setQ = server ? onQuery : setOwn;
  const defs: ColDef[] = useMemo(() => cols.map((c) => ({ id: c.id, w: c.w, min: c.min, max: c.max, pinned: c.pinned, off: c.off })), [cols]);
  const tbl = useTablePrefs(screen, defs);
  const byId = useMemo(() => new Map(cols.map((c) => [c.id, c])), [cols]);
  const needle = server ? '' : q.trim().toLowerCase();
  const shown = useMemo(() => (needle ? rows.filter((r) => cols.some((c) => !c.action && c.text(r).toLowerCase().includes(needle))) : rows), [rows, cols, needle]);
  // TA-2: group by one column (kept per screen on this device), each group collapsible with its count and the sum of the numeric columns
  const gKey = `tbl-group:${screen}`;
  const [groupId, setGroupId] = useState<string>(() => loadPref<string>(gKey, ''));
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const groupCol = cols.find((c) => c.id === groupId && !c.action);
  const pickGroup = (id: string) => { setGroupId(id); setFolded(new Set()); savePref(gKey, id); };
  const groups = useMemo(() => {
    if (!groupCol) return null;
    const m = new Map<string, T[]>();
    for (const r of shown) { const k = groupCol.text(r).trim(); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()];
  }, [shown, groupCol]);
  const groupable = cols.filter((c) => !c.action);
  const groupMenu = (
    <label className="flex items-center gap-1 text-xs text-mute" title={t('tstd.group_hint')}>
      <span>{t('tstd.group_by')}</span>
      <select className="input w-auto py-1" data-testid={`${testid}-group`} aria-label={t('tstd.group_by')} value={groupCol ? groupCol.id : ''} onChange={(e) => pickGroup(e.target.value)}>
        <option value="">{t('tstd.group_none')}</option>
        {groupable.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
    </label>
  );
  // TA-3: a summary row under the table, one chosen aggregate per numeric column (kept per screen on this device)
  const aKey = `tbl-agg:${screen}`;
  const [aggs, setAggs] = useState<Record<string, string>>(() => loadPref<Record<string, string>>(aKey, {}));
  const numCols = tbl.cols.filter((v) => byId.get(v.id)?.num);
  const setAgg = (id: string, a: string) => setAggs((cur) => { const n = { ...cur, [id]: a }; savePref(aKey, n); return n; });
  const aggOf = (c: StdCol<T>, a: string): string => {
    const v = shown.map((r) => c.num?.(r)).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    if (a === 'count') return String(v.length);
    if (!v.length) return '—';
    const r = a === 'avg' ? v.reduce((x, y) => x + y, 0) / v.length : a === 'min' ? Math.min(...v) : a === 'max' ? Math.max(...v) : v.reduce((x, y) => x + y, 0);
    return String(Math.round(r * 100) / 100);
  };
  // DS-3: the card list under 640px; the person can switch to the full scrolling table
  const narrow = useNarrow();
  const [fullTable, setFullTable] = useState(false);
  const visCols = tbl.cols.map((v) => byId.get(v.id)).filter((c): c is StdCol<T> => !!c);
  const titleCol = visCols.find((c) => c.card === 'title') ?? visCols.find((c) => !c.action);
  const statusCol = visCols.find((c) => c.card === 'status');
  const cardsCfg = useUiFeatures().cards; // Settings > Screens > Interface: cards off for a screen, or its two key lines
  const cardsOff = !!cardsCfg?.off?.includes(screen);
  const chosen = (cardsCfg?.lines?.[screen] ?? []).map((id) => visCols.find((c) => c.id === id && !c.action)).filter((c): c is StdCol<T> => !!c);
  const marked = visCols.filter((c) => c.card === 'line');
  const lineCols = (chosen.length ? chosen : marked.length ? marked : visCols.filter((c) => !c.action && c !== titleCol && c !== statusCol)).slice(0, 2);
  const cardMode = narrow && !fullTable && !cardsOff && !!titleCol;
  const label = (id: string) => byId.get(id)?.label ?? id;
  const exportCols = tbl.cols.map((c) => byId.get(c.id)).filter((c): c is StdCol<T> => !!c && !c.action);
  const [altId, setAltId] = useState<'table' | 'calendar' | 'timeline'>(() => { const v = loadPref<string>(`tbl-view:${screen}`, 'table'); return v === 'calendar' || v === 'timeline' ? v : 'table'; });
  const alt = dated ? altId : 'table';
  const datedItems = dated ? shown.map((r) => ({ id: rowId(r), label: dated.label(r), date: dated.date(r).slice(0, 10), late: dated.late?.(r) })) : [];
  const viewOpts: ViewOption[] = [
    { id: 'table', label: t('view.list'), hint: t('view.list_hint'), icon: <Table2 size={14} />, testid: `${testid}-layout-table` },
    { id: 'calendar', label: t('calview.title'), hint: t('view.calendar_hint'), icon: <CalendarDays size={14} />, testid: `${testid}-layout-calendar` },
    { id: 'timeline', label: t('timeline.title'), hint: t('timeline.view_hint'), icon: <CalendarRange size={14} />, testid: `${testid}-layout-timeline` },
  ];
  const pickAlt = (id: string) => { const v = id === 'calendar' || id === 'timeline' ? id : 'table'; setAltId(v); savePref(`tbl-view:${screen}`, v); };
  const openById = (id: string) => { const r = rows.find((x) => rowId(x) === id); if (r && onOpen) onOpen(r); };
  const bar = (
    <TableToolbar testid={`${testid}-toolbar`} kind="grid"
      views={views}
      filter={filter}
      search={<SearchBox value={q} onChange={setQ} testid={searchTestId ?? `${testid}-search`} placeholder={t('tstd.search_table')} />}
      extra={<>{extra}{groupMenu}</>}
      count={<TableCount testid={`${testid}-count`} noun={noun} total={total ?? rows.length} filtered={needle ? shown.length : total ?? rows.length} active={!!q.trim()} onClear={() => setQ('')} />}
      primary={primary}
      layout={<LayoutPanel testid={`${testid}-layout`} table={alt === 'table' ? tbl : undefined} views={dated ? { value: alt, options: viewOpts, onChange: pickAlt } : undefined} />}
      columns={<ColumnMenu density={false} api={tbl} label={label} />}
      exporter={<ExportCsvButton testid={`${testid}-export`} name={exportName} head={exportCols.map((c) => c.label)} rows={() => shown.map((r) => exportCols.map((c) => c.text(r)))} />}
      more={more} />
  );
  if (error) return <>{bar}<ErrorState onRetry={onRetry} /></>;
  if (loading) return <>{bar}<LoadingSkeleton /></>;
  return (
    <div data-testid={testid}>
      {bar}
      {children}
      {dated && alt === 'calendar' && <DatedCalendar testid={testid} items={datedItems} onOpen={openById} />}
      {dated && alt === 'timeline' && <DatedTimeline testid={testid} items={datedItems} onOpen={openById} />}
      {narrow && titleCol && !cardsOff && <div className="mb-2 text-end"><button type="button" className="btn" data-testid={`${testid}-view-toggle`} onClick={() => setFullTable((f) => !f)}>{fullTable ? t('tstd.show_cards') : t('tstd.show_full')}</button></div>}
      <div hidden={alt !== 'table'} className={cardMode ? 'space-y-2' : 'card overflow-x-auto'} data-view={cardMode ? 'cards' : 'table'} role="table" aria-label={testid} {...displayAttrs(tbl.display)}>
        {!cardMode && <HeaderRow api={tbl} label={label} testid={`${testid}-head`} colTestId={headTestId} />}
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {(groups ?? [['', shown] as [string, T[]]]).map(([g, list]) => {
            const isFolded = !!groups && folded.has(g);
            return (
            <Fragment key={`g:${g}`}>
            {groups && (
              <div role="row" data-testid={`${testid}-group-${g}`} className="flex items-center gap-2 border-b border-line bg-card2 px-2 py-1 text-sm font-medium" style={{ minWidth: totalWidth(tbl.cols, false) }}>
                <button type="button" className="flex items-center gap-1" aria-expanded={!isFolded} data-testid={`${testid}-group-toggle-${g}`} onClick={() => setFolded((f) => { const n = new Set(f); if (n.has(g)) n.delete(g); else n.add(g); return n; })}>
                  <span aria-hidden>{isFolded ? (document.dir === 'rtl' ? '◂' : '▸') : '▾'}</span>
                  <span dir="auto">{g || t('tstd.group_blank')}</span>
                </button>
                <span className="chip" data-testid={`${testid}-group-count-${g}`}>{list.length}</span>
                {cols.filter((c) => c.num && tbl.cols.some((v) => v.id === c.id)).map((c) => <span key={c.id} className="text-xs text-mute">{c.label}: <span className="mono">{list.reduce((a, r) => a + (c.num?.(r) ?? 0), 0)}</span></span>)}
              </div>
            )}
            {!isFolded && list.map((r) => {
            const id = rowId(r), on = id === activeId;
            return (
              <Fragment key={id}>
              {cardMode && titleCol ? (
                <div role="row" tabIndex={onOpen ? 0 : undefined} data-testid={rowTestId ? rowTestId(r) : `${testid}-row-${id}`} data-card="1" aria-selected={onOpen ? on : undefined} {...rowAttrs?.(r)}
                  onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } : undefined}
                  className={`card p-3 text-sm ${onOpen ? 'cursor-pointer' : ''} ${on ? 'bg-accentSoft' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div role="cell" data-col={titleCol.id} className="min-w-0 break-words font-medium">{titleCol.cell(r)}</div>
                    {statusCol && <div role="cell" data-col={statusCol.id} className="shrink-0">{statusCol.cell(r)}</div>}
                  </div>
                  {lineCols.map((c) => <div key={c.id} role="cell" data-col={c.id} className="mt-1 flex gap-2 text-xs text-mute"><span className="shrink-0">{c.label}</span><span className="min-w-0 break-words text-ink">{c.cell(r)}</span></div>)}
                </div>
              ) : (
              <div role="row" tabIndex={onOpen ? 0 : undefined} data-testid={rowTestId ? rowTestId(r) : `${testid}-row-${id}`} aria-selected={onOpen ? on : undefined} {...rowAttrs?.(r)}
                onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } : undefined}
                style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false) }}
                className={`grid items-start border-b border-line text-sm ${rowPad(tbl.density)} ${onOpen ? 'cursor-pointer' : ''} ${on ? 'bg-accentSoft' : 'bg-card hover:bg-hover'}`}>
                {tbl.cols.map((c) => {
                  const p = pin(c, false);
                  return <div key={c.id} role="cell" data-col={c.id} className={`min-w-0 px-2 ${byId.get(c.id)?.multi ? 'py-1' : 'truncate'} ${p.className}`} style={p.style}>{byId.get(c.id)?.cell(r)}</div>;
                })}
              </div>
              )}
              {rowExpand?.(r)}
              </Fragment>
            );
          })}
            </Fragment>
            );
          })}
        </div>
      </div>
      {!cardMode && numCols.length > 0 && shown.length > 0 && (
        <div role="row" data-testid={`${testid}-summary`} className="mt-1 grid items-center border-t border-line bg-card2 text-sm font-medium"
          style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false) }}>
          {tbl.cols.map((v, i) => {
            const c = byId.get(v.id);
            if (!c?.num) return <div key={v.id} role="cell" className="px-2 py-1 text-mute">{i === 0 ? t('tstd.summary') : ''}</div>;
            const a = aggs[v.id] ?? 'sum';
            return (
              <div key={v.id} role="cell" className="flex items-center gap-1 px-2 py-1">
                <select className="rounded border border-line bg-card text-xs" data-testid={`${testid}-agg-${v.id}`} aria-label={`${c.label}: ${t('tstd.aggregate')}`} title={t('tstd.aggregate')} value={a} onChange={(e) => setAgg(v.id, e.target.value)}>
                  {['sum', 'avg', 'min', 'max', 'count'].map((k) => <option key={k} value={k}>{t(`tstd.agg_${k}`)}</option>)}
                </select>
                <span className="mono" data-testid={`${testid}-agg-value-${v.id}`}>{aggOf(c, a)}</span>
              </div>
            );
          })}
        </div>
      )}
      {!shown.length && <EmptyState title={empty ?? t('tstd.empty')} testid={`${testid}-empty`} />}
      {hasMore && <div className="mt-3 text-center"><button className="btn" data-testid={`${testid}-more`} disabled={loadingMore} onClick={onMore}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
