import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { MAX_GROUP_LEVELS, type ColDef } from '@/lib/tablePrefs';
import { LayoutPanel } from '@/components/LayoutPanel';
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
};

export function StandardTable<T>({ screen, testid, cols, rows, rowId, rowTestId, rowAttrs, views, filter, rowExpand, headTestId, noun = 'items', loading, error, onRetry, empty, onOpen, activeId, extra, primary, more, exportName, query, onQuery, searchTestId, hasMore, onMore, loadingMore, total, children }: {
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
  // TA-2: group by up to three columns, outer level first (kept with the table's prefs, so a saved view keeps it), each group collapsible with its count and the sum of the numeric columns
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const groupCols = useMemo(() => tbl.group.map((id) => cols.find((c) => c.id === id && !c.action)).filter((c): c is StdCol<T> => !!c), [tbl.group, cols]);
  const setGroupLevel = (level: number, id: string) => {
    const cur = groupCols.map((c) => c.id);
    const next = id ? [...cur.slice(0, level), id, ...cur.slice(level + 1).filter((x) => x !== id)] : cur.slice(0, level);
    setFolded(new Set());
    tbl.setGroup(next.filter((x, i) => next.indexOf(x) === i));
  };
  type GNode = { path: string[]; name: string; rows: T[]; kids: GNode[] | null };
  const groups = useMemo(() => {
    if (!groupCols.length) return null;
    const build = (list: T[], depth: number, parent: string[]): GNode[] => {
      const m = new Map<string, T[]>();
      for (const r of list) { const k = groupCols[depth].text(r).trim(); const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); }
      return [...m.entries()].map(([name, rows]) => ({ path: [...parent, name], name, rows, kids: depth + 1 < groupCols.length ? build(rows, depth + 1, [...parent, name]) : null }));
    };
    return build(shown, 0, []);
  }, [shown, groupCols]);
  const groupable = cols.filter((c) => !c.action);
  const groupMenu = (
    <span className="flex items-center gap-1 text-xs text-mute" title={t('tstd.group_hint')}>
      {[...groupCols, undefined].slice(0, MAX_GROUP_LEVELS).map((gc, level) => (
        <label key={level} className="flex items-center gap-1">
          <span>{level === 0 ? t('tstd.group_by') : t('tstd.group_then')}</span>
          <select className="input w-auto py-1" data-testid={level === 0 ? `${testid}-group` : `${testid}-group-${level + 1}`} aria-label={level === 0 ? t('tstd.group_by') : t('tstd.group_then')} value={gc ? gc.id : ''} onChange={(e) => setGroupLevel(level, e.target.value)}>
            <option value="">{level === 0 ? t('tstd.group_none') : t('tstd.group_no_more')}</option>
            {groupable.filter((c) => c.id === gc?.id || !groupCols.some((x) => x.id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      ))}
    </span>
  );
  const label = (id: string) => byId.get(id)?.label ?? id;
  const exportCols = tbl.cols.map((c) => byId.get(c.id)).filter((c): c is StdCol<T> => !!c && !c.action);
  const bar = (
    <TableToolbar testid={`${testid}-toolbar`} kind="grid"
      views={views}
      filter={filter}
      search={<SearchBox value={q} onChange={setQ} testid={searchTestId ?? `${testid}-search`} placeholder={t('tstd.search_table')} />}
      extra={<>{extra}{groupMenu}</>}
      count={<TableCount testid={`${testid}-count`} noun={noun} total={total ?? rows.length} filtered={needle ? shown.length : total ?? rows.length} active={!!q.trim()} onClear={() => setQ('')} />}
      primary={primary}
      layout={<LayoutPanel testid={`${testid}-layout`} table={tbl} />}
      columns={<ColumnMenu density={false} api={tbl} label={label} />}
      exporter={<ExportCsvButton testid={`${testid}-export`} name={exportName} head={exportCols.map((c) => c.label)} rows={() => shown.map((r) => exportCols.map((c) => c.text(r)))} />}
      more={more} />
  );
  const rowNode = (r: T) => {
            const id = rowId(r), on = id === activeId;
            return (
              <Fragment key={id}>
              <div role="row" tabIndex={onOpen ? 0 : undefined} data-testid={rowTestId ? rowTestId(r) : `${testid}-row-${id}`} aria-selected={onOpen ? on : undefined} {...rowAttrs?.(r)}
                onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } : undefined}
                style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false) }}
                className={`grid items-start border-b border-line text-sm ${rowPad(tbl.density)} ${onOpen ? 'cursor-pointer' : ''} ${on ? 'bg-accentSoft' : 'bg-card hover:bg-hover'}`}>
                {tbl.cols.map((c) => {
                  const p = pin(c, false);
                  return <div key={c.id} role="cell" data-col={c.id} className={`min-w-0 px-2 ${byId.get(c.id)?.multi ? 'py-1' : 'truncate'} ${p.className}`} style={p.style}>{byId.get(c.id)?.cell(r)}</div>;
                })}
              </div>
              {rowExpand?.(r)}
              </Fragment>
            );
  };
  const renderGroups = (nodes: GNode[], depth: number): ReactNode => nodes.map((n) => {
    const g = n.path.join('/'), isFolded = folded.has(g);
    return (
      <Fragment key={`g:${g}`}>
        <div role="row" data-testid={`${testid}-group-${g}`} data-depth={depth} className="flex items-center gap-2 border-b border-line bg-card2 px-2 py-1 text-sm font-medium" style={{ minWidth: totalWidth(tbl.cols, false), paddingInlineStart: `${0.5 + depth * 1.25}rem` }}>
          <button type="button" className="flex items-center gap-1" aria-expanded={!isFolded} data-testid={`${testid}-group-toggle-${g}`} onClick={() => setFolded((f) => { const x = new Set(f); if (x.has(g)) x.delete(g); else x.add(g); return x; })}>
            <span aria-hidden>{isFolded ? (document.dir === 'rtl' ? '◂' : '▸') : '▾'}</span>
            <span dir="auto">{n.name || t('tstd.group_blank')}</span>
          </button>
          <span className="chip" data-testid={`${testid}-group-count-${g}`}>{n.rows.length}</span>
          {cols.filter((c) => c.num && tbl.cols.some((v) => v.id === c.id)).map((c) => <span key={c.id} className="text-xs text-mute">{c.label}: <span className="mono">{n.rows.reduce((a, r) => a + (c.num?.(r) ?? 0), 0)}</span></span>)}
        </div>
        {!isFolded && (n.kids ? renderGroups(n.kids, depth + 1) : n.rows.map(rowNode))}
      </Fragment>
    );
  });
  if (error) return <>{bar}<ErrorState onRetry={onRetry} /></>;
  if (loading) return <>{bar}<LoadingSkeleton /></>;
  return (
    <div data-testid={testid}>
      {bar}
      {children}
      <div className="card overflow-x-auto" role="table" aria-label={testid} {...displayAttrs(tbl.display)}>
        <HeaderRow api={tbl} label={label} testid={`${testid}-head`} colTestId={headTestId} />
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {groups ? renderGroups(groups, 0) : shown.map(rowNode)}
        </div>
      </div>
      {!shown.length && <EmptyState title={empty ?? t('tstd.empty')} testid={`${testid}-empty`} />}
      {hasMore && <div className="mt-3 text-center"><button className="btn" data-testid={`${testid}-more`} disabled={loadingMore} onClick={onMore}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
