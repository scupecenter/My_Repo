import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import type { ColDef } from '@/lib/tablePrefs';
import { LayoutPanel } from '@/components/LayoutPanel';
import { ColumnMenu, HeaderRow, pin, rowPad, totalWidth, tracks, useTablePrefs, type HeaderMenuItem } from './TableKit';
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
  const { t, i18n } = useTranslation();
  const [own, setOwn] = useState('');
  const server = onQuery !== undefined;
  const q = server ? query ?? '' : own;
  const setQ = server ? onQuery : setOwn;
  const defs: ColDef[] = useMemo(() => cols.map((c) => ({ id: c.id, w: c.w, min: c.min, max: c.max, pinned: c.pinned, off: c.off })), [cols]);
  const tbl = useTablePrefs(screen, defs);
  const byId = useMemo(() => new Map(cols.map((c) => [c.id, c])), [cols]);
  const needle = server ? '' : q.trim().toLowerCase();
  const shown = useMemo(() => (needle ? rows.filter((r) => cols.some((c) => !c.action && c.text(r).toLowerCase().includes(needle))) : rows), [rows, cols, needle]);
  const label = (id: string) => byId.get(id)?.label ?? id;
  // A1: sort by one column and then by a second one, on the rows that are loaded. A table that pages from the server keeps the server order.
  const [sort, setSort] = useState<{ id: string; dir: 'asc' | 'desc' }[]>([]);
  const canSort = !hasMore && !(total !== undefined && total > rows.length);
  const collator = useMemo(() => new Intl.Collator(i18n.language, { numeric: true, sensitivity: 'base' }), [i18n.language]);
  const ordered = useMemo(() => {
    const keys = canSort ? sort.filter((k) => byId.has(k.id) && !byId.get(k.id)!.action) : [];
    if (!keys.length) return shown;
    const cmp = (a: T, b: T): number => {
      for (const k of keys) {
        const c = byId.get(k.id)!;
        const x = c.text(a).trim(), y = c.text(b).trim();
        if (x === y) continue;
        if (!x) return 1;
        if (!y) return -1;
        const r = collator.compare(x, y);
        if (r !== 0) return k.dir === 'asc' ? r : -r;
      }
      return 0;
    };
    return shown.map((r, i) => ({ r, i })).sort((a, b) => cmp(a.r, b.r) || a.i - b.i).map((x) => x.r);
  }, [shown, sort, canSort, byId, collator]);
  const setLevel = (id: string, dir: 'asc' | 'desc', second: boolean) =>
    setSort((cur) => {
      if (!second || !cur.length || cur[0]!.id === id) return [{ id, dir }];
      return [cur[0]!, { id, dir }];
    });
  const colMenu = (id: string): HeaderMenuItem[] => {
    const c = byId.get(id);
    if (!canSort || !c || c.action) return [];
    const first = sort[0];
    const items: HeaderMenuItem[] = [
      { id: 'sort-asc', label: t('tstd.sort_asc'), testid: `${testid}-sort-asc-${id}`, onSelect: () => setLevel(id, 'asc', false) },
      { id: 'sort-desc', label: t('tstd.sort_desc'), testid: `${testid}-sort-desc-${id}`, onSelect: () => setLevel(id, 'desc', false) },
    ];
    if (first && first.id !== id) {
      items.push({ id: 'then-asc', label: t('tstd.then_asc'), testid: `${testid}-then-asc-${id}`, onSelect: () => setLevel(id, 'asc', true) });
      items.push({ id: 'then-desc', label: t('tstd.then_desc'), testid: `${testid}-then-desc-${id}`, onSelect: () => setLevel(id, 'desc', true) });
    }
    if (sort.length) items.push({ id: 'sort-clear', label: t('tstd.sort_clear'), testid: `${testid}-sort-clear-${id}`, onSelect: () => setSort([]) });
    return items;
  };
  const sortLine = canSort ? sort.filter((k) => byId.has(k.id)).map((k) => `${label(k.id)} ${k.dir === 'asc' ? '↑' : '↓'}`).join(' → ') : '';
  const exportCols = tbl.cols.map((c) => byId.get(c.id)).filter((c): c is StdCol<T> => !!c && !c.action);
  const bar = (
    <TableToolbar testid={`${testid}-toolbar`} kind="grid"
      views={views}
      filter={filter}
      search={<SearchBox value={q} onChange={setQ} testid={searchTestId ?? `${testid}-search`} placeholder={t('tstd.search_table')} />}
      extra={extra}
      count={<TableCount testid={`${testid}-count`} noun={noun} total={total ?? rows.length} filtered={needle ? shown.length : total ?? rows.length} active={!!q.trim()} onClear={() => setQ('')} />}
      primary={primary}
      layout={<LayoutPanel testid={`${testid}-layout`} table={tbl} />}
      columns={<ColumnMenu density={false} api={tbl} label={label} />}
      exporter={<ExportCsvButton testid={`${testid}-export`} name={exportName} head={exportCols.map((c) => c.label)} rows={() => ordered.map((r) => exportCols.map((c) => c.text(r)))} />}
      more={more} />
  );
  if (error) return <>{bar}<ErrorState onRetry={onRetry} /></>;
  if (loading) return <>{bar}<LoadingSkeleton /></>;
  return (
    <div data-testid={testid}>
      {bar}
      {children}
      {sortLine && (
        <p className="mb-1 text-xs text-mute" data-testid={`${testid}-sortline`}>
          {t('tstd.sorted_by', { list: sortLine })} <button type="button" className="underline" data-testid={`${testid}-sort-reset`} onClick={() => setSort([])}>{t('tstd.sort_clear')}</button>
        </p>
      )}
      <div className="card overflow-x-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent" role="grid" tabIndex={0} aria-label={testid} {...displayAttrs(tbl.display)}>
        <HeaderRow api={tbl} label={label} testid={`${testid}-head`} colTestId={headTestId} colMenu={canSort ? colMenu : undefined} sort={canSort ? sort : undefined} />
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {ordered.map((r) => {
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
          })}
        </div>
      </div>
      {!shown.length && <EmptyState title={empty ?? t('tstd.empty')} testid={`${testid}-empty`} />}
      {hasMore && <div className="mt-3 text-center"><button className="btn" data-testid={`${testid}-more`} disabled={loadingMore} onClick={onMore}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
