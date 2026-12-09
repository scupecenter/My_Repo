import { Fragment, useMemo, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import type { ColDef } from '@/lib/tablePrefs';
import { LayoutPanel } from '@/components/LayoutPanel';
import { ColumnMenu, HeaderRow, SelectBox, pin, rowPad, totalWidth, tracks, useTablePrefs, type TableApi } from './TableKit';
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
  cell: (r: T, index: number) => ReactNode;
  /** plain text of the cell: searched and exported */
  text: (r: T) => string;
  /** the cell is not exported or searched (a button column) */
  action?: boolean;
  /** the cell holds several lines (chips, details): it is not cut to one line */
  multi?: boolean;
};

/** One row of the list mode: the props the screen adds to it (state attributes, formats, the open and preview keys). */
export type StdRowProps = {
  attrs?: Record<string, string | number | boolean | undefined>;
  className?: string;
  style?: CSSProperties;
  title?: string;
  current?: boolean;
  onClick?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
};
export type StdCellProps = { attrs?: Record<string, string | undefined>; style?: CSSProperties; title?: string };
export type StdList<T> = {
  /** the column preferences, owned by the screen (it adds its own column menu and layout) */
  table: TableApi;
  colMenu?: ComponentProps<typeof HeaderRow>['colMenu'];
  /** a select column: the header box and one box per row */
  select?: {
    head: NonNullable<ComponentProps<typeof HeaderRow>['select']>;
    checked: (r: T) => boolean;
    onChange: (r: T) => void;
    label: (r: T) => string;
    testid: (r: T) => string;
    hidden?: (r: T) => boolean;
  };
  cardTestId: string;
  scrollTestId: string;
  listTestId: string;
  rowProps?: (r: T, index: number) => StdRowProps;
  cellProps?: (colId: string, r: T) => StdCellProps;
  /** states shown inside the list (loading, empty, error) */
  footer?: ReactNode;
};

export type StdProps<T> = {
  screen: string;
  /** The register list mode: the screen owns the preferences and the toolbar, and this renders the header row, the selectable rows and the cells of the same table standard (no feature of the register list is dropped). */
  list?: StdList<T>;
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
};

export function StandardTable<T>(p: StdProps<T>) {
  return p.list ? <StdListView {...p} list={p.list} /> : <StdOwned {...p} />;
}

function StdOwned<T>({ screen, testid, cols, rows, rowId, rowTestId, rowAttrs, views, filter, rowExpand, headTestId, noun = 'items', loading, error, onRetry, empty, onOpen, activeId, extra, primary, more, exportName, query, onQuery, searchTestId, hasMore, onMore, loadingMore, total, children }: StdProps<T>) {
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
  const label = (id: string) => byId.get(id)?.label ?? id;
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
      exporter={<ExportCsvButton testid={`${testid}-export`} name={exportName} head={exportCols.map((c) => c.label)} rows={() => shown.map((r) => exportCols.map((c) => c.text(r)))} />}
      more={more} />
  );
  if (error) return <>{bar}<ErrorState onRetry={onRetry} /></>;
  if (loading) return <>{bar}<LoadingSkeleton /></>;
  return (
    <div data-testid={testid}>
      {bar}
      {children}
      <div className="card overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" role="table" tabIndex={0} aria-label={testid} {...displayAttrs(tbl.display)}>
        <HeaderRow api={tbl} label={label} testid={`${testid}-head`} colTestId={headTestId} />
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {shown.map((r) => {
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

function StdListView<T>({ cols, rows, rowId, rowTestId, headTestId, list }: StdProps<T> & { list: StdList<T> }) {
  const tbl = list.table;
  const byId = useMemo(() => new Map(cols.map((c) => [c.id, c])), [cols]);
  const label = (id: string) => byId.get(id)?.label ?? id;
  const sel = list.select;
  return (
    <div className="card gx overflow-hidden" {...displayAttrs(tbl.display)} data-testid={list.cardTestId}>
      <div className="relative max-h-[calc(100vh-18rem)] min-h-40 overflow-auto" data-testid={list.scrollTestId}>
        <HeaderRow api={tbl} label={label} colMenu={list.colMenu} select={sel?.head} colTestId={headTestId} />
        <div data-testid={list.listTestId} role="list" style={{ minWidth: totalWidth(tbl.cols, !!sel) }}>
          {rows.map((r, i) => {
            const rp = list.rowProps?.(r, i) ?? {};
            return (
              <div key={rowId(r)} role="listitem" tabIndex={0} aria-current={rp.current ? 'true' : undefined} data-testid={rowTestId ? rowTestId(r) : undefined}
                {...rp.attrs} title={rp.title} onClick={rp.onClick} onKeyDown={rp.onKeyDown}
                style={{ gridTemplateColumns: tracks(tbl.cols, !!sel), ...rp.style }}
                className={`grid w-full cursor-pointer items-center border-b border-line text-start text-sm ${rowPad(tbl.density)} ${rp.className ?? ''}`}>
                {sel && (
                  <div className="sticky start-0 z-10 flex items-center justify-center gap-1 bg-inherit">
                    {!sel.hidden?.(r) && <SelectBox checked={sel.checked(r)} onChange={() => sel.onChange(r)} label={sel.label(r)} testid={sel.testid(r)} />}
                  </div>
                )}
                {tbl.cols.map((c) => {
                  const p = pin(c, !!sel, tbl.cols);
                  const cp = list.cellProps?.(c.id, r) ?? {};
                  return (
                    <div key={c.id} data-col={c.id} {...cp.attrs} title={cp.title} className={`min-w-0 px-2 ${p.className}`} style={{ ...p.style, ...cp.style }}>
                      {byId.get(c.id)?.cell(r, i)}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {list.footer}
        </div>
      </div>
    </div>
  );
}

