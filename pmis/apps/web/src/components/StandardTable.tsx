import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import type { ColDef } from '@/lib/tablePrefs';
import { fmtTotal } from '@/lib/columnTotals';
import { LayoutPanel } from '@/components/LayoutPanel';
import { ColumnMenu, HeaderRow, pin, rowPad, SelectBox, totalWidth, tracks, useTablePrefs } from './TableKit';
import { displayAttrs, ExportCsvButton, SearchBox, TableCount, TableToolbar, type TableNoun } from './TableStandard';
import { useEngineVirtualizer, useTableEngine, type EngineValue } from './TableEngine';

/**
 * The table standard for the small tables of a detail page (the tabs of the site page, and any table with a few dozen rows that is read from one
 * request): the same toolbar as every site-data screen (search, count, columns, export of the view), the same header row (reorder,
 * resize, hide) and the same row look, all kept per user and screen like the big tables. Saved views and the + Filter tree
 * are not part of it: a table of one site has a search and, where it needs one, its own quick filters in the `extra` slot.
 *
 * Row model (sort, filter, selection, pagination, totals, export scope) is the one TanStack engine (TableEngine.tsx);
 * column order/visibility/width/pinning/density stay in the TableKit prefs the engine mirrors. Long tables virtualise
 * through TanStack Virtual past 150 rows; `pageSize` pages instead where a screen asks for pages.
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
  /** raw value for sorting/totals; defaults to the text */
  value?: (r: T) => EngineValue;
  /** numeric column: shown in the totals row when `totals` is on */
  numeric?: boolean;
  sortable?: boolean;
  filterable?: boolean;
  /** the cell is not exported or searched (a button column) */
  action?: boolean;
  /** the cell holds several lines (chips, details): it is not cut to one line */
  multi?: boolean;
  /** TA-9: the cell is an edit control (input, select, checkbox): not cut to one line, and `text` is its current value for search and export */
  edit?: boolean;
};

export function StandardTable<T>({ screen, testid, cols, rows, rowId, rowTestId, rowAttrs, views, filter, rowExpand, headTestId, noun = 'items', loading, error, onRetry, empty, onOpen, activeId, extra, primary, more, exportName, query, onQuery, searchTestId, hasMore, onMore, loadingMore, total, sort, caption, children, selectable, selected, onSelectedChange, totals, pageSize, columnFilters }: {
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
  /** the column the rows arrive sorted by, where the screen sorts (the engine's initial sort, announced with aria-sort) */
  sort?: { id: string; dir: 'asc' | 'desc' } | null;
  /** human name of the table (its caption): the grid's accessible name, instead of the test id */
  caption?: string;
  /** content under the toolbar (summaries) */
  children?: ReactNode;
  /** row checkboxes through the engine selection */
  selectable?: boolean;
  selected?: ReadonlySet<string>;
  onSelectedChange?: (ids: Set<string>) => void;
  /** totals row over the filtered rows for the numeric columns */
  totals?: boolean;
  /** client pagination with this page size (instead of virtual scrolling) */
  pageSize?: number;
  /** a filter input under each filterable header */
  columnFilters?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [own, setOwn] = useState('');
  const server = onQuery !== undefined;
  const q = server ? query ?? '' : own;
  const setQ = server ? onQuery : setOwn;
  const defs: ColDef[] = useMemo(() => cols.map((c) => ({ id: c.id, w: c.w, min: c.min, max: c.max, pinned: c.pinned, off: c.off })), [cols]);
  const tbl = useTablePrefs(screen, defs);
  const byId = useMemo(() => new Map(cols.map((c) => [c.id, c])), [cols]);
  const engine = useTableEngine<T>({
    rows,
    cols,
    rowId,
    lang: i18n.language,
    tbl,
    globalFilter: server ? '' : q,
    selected,
    onSelectedChange,
    enableRowSelection: !!selectable,
    pageSize,
    initialSorting: sort ? [{ id: sort.id, desc: sort.dir === 'desc' }] : [],
  });
  const shown = engine.pageRows.map((r) => r.original);
  const filteredCount = engine.filteredRows.length;
  const label = (id: string) => byId.get(id)?.label ?? id;
  const sel = !!selectable;
  const allPicked = shown.length > 0 && shown.every((r) => engine.selected.has(rowId(r)));
  const scrollRef = useRef<HTMLDivElement>(null);
  const virt = useEngineVirtualizer({
    count: shown.length,
    scrollRef,
    density: tbl.density,
    enabled: !pageSize && !rowExpand && !engine.groupBy,
  });
  const visible = shown.slice(virt.start, virt.end);
  const totalFigures = totals ? engine.totals('sum') : {};
  const numericVisible = tbl.cols.filter((c) => byId.get(c.id)?.numeric && !byId.get(c.id)?.action);
  const bar = (
    <TableToolbar testid={`${testid}-toolbar`} kind="grid"
      views={views}
      filter={filter}
      search={<SearchBox value={q} onChange={setQ} testid={searchTestId ?? `${testid}-search`} placeholder={t('tstd.search_table')} />}
      extra={extra}
      count={<TableCount testid={`${testid}-count`} noun={noun} total={total ?? rows.length} filtered={server ? total ?? rows.length : filteredCount} active={!!q.trim()} onClear={() => setQ('')} />}
      primary={primary}
      layout={<LayoutPanel testid={`${testid}-layout`} table={tbl} />}
      columns={<ColumnMenu density={false} api={tbl} label={label} />}
      exporter={<ExportCsvButton testid={`${testid}-export`} name={exportName} head={engine.exportData().head} rows={() => engine.exportData().rows} />}
      more={more} />
  );
  if (error) return <>{bar}<ErrorState onRetry={onRetry} /></>;
  if (loading) return <>{bar}<LoadingSkeleton /></>;
  return (
    <div data-testid={testid}>
      {bar}
      {children}
      <div ref={scrollRef} className={`card overflow-x-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent ${virt.on ? 'max-h-[calc(100dvh-18rem)] overflow-y-auto' : ''}`} role="grid" tabIndex={0} aria-label={caption ?? testid} {...displayAttrs(tbl.display)}>
        <HeaderRow api={tbl} label={label} testid={`${testid}-head`} colTestId={headTestId}
          sortState={engine.sorting} onSort={engine.toggleSort} sortable={(id) => !byId.get(id)?.action && byId.get(id)?.sortable !== false}
          select={sel ? {
            checked: allPicked,
            indeterminate: engine.selected.size > 0 && !allPicked,
            onChange: () => engine.table.toggleAllPageRowsSelected(!allPicked),
            label: t('table.select_all'),
            testid: `${testid}-select-all`,
          } : undefined} />
        {columnFilters && (
          <div role="row" data-testid={`${testid}-filters`} className="grid items-center border-b border-line bg-card2" style={{ gridTemplateColumns: tracks(tbl.cols, sel), minWidth: totalWidth(tbl.cols, sel) }}>
            {sel && <div role="cell" />}
            {tbl.cols.map((c) => {
              const col = byId.get(c.id);
              const value = String(engine.columnFilters.find((f) => f.id === c.id)?.value ?? '');
              return (
                <div key={c.id} role="cell" className="min-w-0 px-1 py-1">
                  {col && !col.action && col.filterable !== false && (
                    <input type="search" className="input w-full px-1 py-0.5 text-xs" data-testid={`${testid}-filter-${c.id}`}
                      aria-label={t('table.filter_col', { col: col.label })} placeholder={t('table.filter_col', { col: col.label })} value={value}
                      onChange={(e) => engine.setColumnFilters(e.target.value
                        ? [...engine.columnFilters.filter((f) => f.id !== c.id), { id: c.id, value: e.target.value }]
                        : engine.columnFilters.filter((f) => f.id !== c.id))} />
                  )}
                </div>
              );
            })}
          </div>
        )}
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {virt.padTop > 0 && <div role="presentation" data-testid={`${testid}-pad-top`} style={{ height: virt.padTop, minWidth: totalWidth(tbl.cols, sel) }} />}
          {visible.map((r, vi) => {
            const i = virt.start + vi;
            const id = rowId(r), on = id === activeId;
            const grp = engine.groupBy ? engine.groups.find((g) => g.start === i) : undefined;
            return (
              <Fragment key={id}>
              {grp && engine.groupBy && (
                <div role="row" data-testid={`${testid}-group-${grp.value || 'blank'}`} data-group={grp.value}
                  style={{ minWidth: totalWidth(tbl.cols, sel) }}
                  className="sticky start-0 z-10 border-b border-line bg-card2 px-2 py-1 text-sm font-semibold">
                  {engine.groupBy.label}: {grp.value || '—'} ({grp.count})
                  {totals && numericVisible.map((c) => (
                    <span key={c.id} data-testid={`${testid}-group-total-${c.id}`} className="ms-3 tabular-nums">
                      {c.label}: {fmtTotal(grp.totals[c.id] ?? null, i18n.language)}
                    </span>
                  ))}
                </div>
              )}
              <div role="row" tabIndex={onOpen ? 0 : undefined} data-testid={rowTestId ? rowTestId(r) : `${testid}-row-${id}`} aria-selected={sel ? engine.selected.has(id) : onOpen ? on : undefined} data-row-index={i} {...rowAttrs?.(r)}
                onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } : undefined}
                style={{ gridTemplateColumns: tracks(tbl.cols, sel), minWidth: totalWidth(tbl.cols, sel) }}
                className={`grid items-start border-b border-line text-sm ${rowPad(tbl.density)} ${onOpen ? 'cursor-pointer' : ''} ${on ? 'bg-accentSoft' : 'bg-card hover:bg-hover'}`}>
                {sel && (
                  <div role="cell" className="sticky start-0 z-10 flex justify-center bg-inherit">
                    <SelectBox checked={engine.selected.has(id)} onChange={() => engine.table.getRow(id)?.toggleSelected()} label={t('table.select_row', { code: id })} testid={`${testid}-select-${id}`} />
                  </div>
                )}
                {tbl.cols.map((c) => {
                  const p = pin(c, sel, tbl.cols);
                  return <div key={c.id} role="cell" data-col={c.id} className={`min-w-0 px-2 ${(byId.get(c.id)?.multi || byId.get(c.id)?.edit) ? 'py-1' : 'truncate'} ${p.className}`} style={p.style}>{byId.get(c.id)?.cell(r)}</div>;
                })}
              </div>
              {rowExpand?.(r)}
              </Fragment>
            );
          })}
          {virt.padBottom > 0 && <div role="presentation" data-testid={`${testid}-pad-bottom`} style={{ height: virt.padBottom, minWidth: totalWidth(tbl.cols, sel) }} />}
        </div>
        {totals && numericVisible.length > 0 && (
          <div role="row" data-testid={`${testid}-totals`} title={t('table.totals_loaded')} className="grid items-center border-t-2 border-line bg-card text-sm font-semibold" style={{ gridTemplateColumns: tracks(tbl.cols, sel), minWidth: totalWidth(tbl.cols, sel) }}>
            {sel && <div role="cell" className="sticky start-0 z-10 bg-inherit" />}
            {tbl.cols.map((c, i) => {
              const p = pin(c, sel, tbl.cols);
              return (
              <div key={c.id} role="cell" data-col={c.id} style={p.style} className={`min-w-0 truncate px-2 py-1 tabular-nums ${p.className}`} data-testid={`${testid}-total-${c.id}`}>
                {byId.get(c.id)?.numeric ? fmtTotal(totalFigures[c.id] ?? null, i18n.language) : i === 0 ? t('totals.label') : ''}
              </div>
              );
            })}
          </div>
        )}
      </div>
      {!shown.length && <EmptyState title={empty ?? t('tstd.empty')} testid={`${testid}-empty`} />}
      {pageSize && engine.pageCount > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2" data-testid={`${testid}-pagination`}>
          <button type="button" className="btn" data-testid={`${testid}-page-prev`} disabled={engine.pagination.pageIndex === 0}
            onClick={() => engine.setPagination((p) => ({ ...p, pageIndex: Math.max(0, p.pageIndex - 1) }))}>{t('table.page_prev')}</button>
          <span data-testid={`${testid}-page-of`}>{t('table.page_of', { page: engine.pagination.pageIndex + 1, pages: engine.pageCount })}</span>
          <button type="button" className="btn" data-testid={`${testid}-page-next`} disabled={engine.pagination.pageIndex + 1 >= engine.pageCount}
            onClick={() => engine.setPagination((p) => ({ ...p, pageIndex: Math.min(engine.pageCount - 1, p.pageIndex + 1) }))}>{t('table.page_next')}</button>
        </div>
      )}
      {hasMore && <div className="mt-3 text-center"><button className="btn" data-testid={`${testid}-more`} disabled={loadingMore} onClick={onMore}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
