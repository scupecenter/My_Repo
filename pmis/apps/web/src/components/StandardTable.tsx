import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import type { ColDef } from '@/lib/tablePrefs';
import { LayoutPanel } from '@/components/LayoutPanel';
import { cellRule, inferKind, rowRule, textValue, TONE_STYLE, type RuleKind } from '@/lib/condFormat';
import { ruleText, type FormatCol } from '@/components/FormatRulesEditor';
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
  /** the kind of value for conditional formatting; read from the cell texts when not given */
  kind?: RuleKind;
  /** the value a conditional formatting rule looks at, when it is not the cell text */
  value?: (r: T) => unknown;
};

export function StandardTable<T>({ screen, testid, cols, rows, rowId, rowTestId, rowAttrs, views, filter, rowExpand, headTestId, noun = 'items', loading, error, onRetry, empty, onOpen, activeId, extra, primary, more, exportName, query, onQuery, searchTestId, hasMore, onMore, loadingMore, total, sort, caption, children }: {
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
  /** the column the rows are sorted by, where the screen sorts (announced with aria-sort) */
  sort?: { id: string; dir: 'asc' | 'desc' } | null;
  /** human name of the table (its caption): the grid's accessible name, instead of the test id */
  caption?: string;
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
  const label = (id: string) => byId.get(id)?.label ?? id;
  // Conditional formatting (decision 2026-11-28, every table): the person's own rules per table; no rule means no change
  const kindOf = useMemo(() => new Map(cols.map((c) => [c.id, c.kind ?? inferKind(rows.map((r) => c.text(r)))])), [cols, rows]);
  const formatCols: FormatCol[] = useMemo(() => cols.filter((c) => !c.action).map((c) => ({ id: c.id, label: c.label, kind: kindOf.get(c.id) ?? 'text' })), [cols, kindOf]);
  const liveRules = tbl.rules?.filter((r) => formatCols.some((c) => c.id === r.col));
  const fmtNow = useMemo(() => new Date(), []);
  const fmtOf = (r: T, id: string) => {
    const c = byId.get(id);
    if (!c) return { v: undefined, shown: undefined };
    const shownText = c.text(r);
    return { v: c.value ? c.value(r) : textValue(kindOf.get(id) ?? 'text', shownText), shown: shownText };
  };
  const exportCols = tbl.cols.map((c) => byId.get(c.id)).filter((c): c is StdCol<T> => !!c && !c.action);
  const bar = (
    <TableToolbar testid={`${testid}-toolbar`} kind="grid"
      views={views}
      filter={filter}
      search={<SearchBox value={q} onChange={setQ} testid={searchTestId ?? `${testid}-search`} placeholder={t('tstd.search_table')} />}
      extra={extra}
      count={<TableCount testid={`${testid}-count`} noun={noun} total={total ?? rows.length} filtered={needle ? shown.length : total ?? rows.length} active={!!q.trim()} onClear={() => setQ('')} />}
      primary={primary}
      layout={<LayoutPanel testid={`${testid}-layout`} table={tbl} formatCols={formatCols} />}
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
      <div className="card overflow-x-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent" role="grid" tabIndex={0} aria-label={caption ?? testid} {...displayAttrs(tbl.display)}>
        <HeaderRow api={tbl} label={label} testid={`${testid}-head`} colTestId={headTestId} sort={sort} />
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {shown.map((r) => {
            const id = rowId(r), on = id === activeId;
            const rowFmt = liveRules?.length ? rowRule(liveRules, (col) => fmtOf(r, col), fmtNow) : undefined;
            return (
              <Fragment key={id}>
              <div role="row" tabIndex={onOpen ? 0 : undefined} data-testid={rowTestId ? rowTestId(r) : `${testid}-row-${id}`} aria-selected={onOpen ? on : undefined} {...rowAttrs?.(r)}
                onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } : undefined}
                data-fmt-row={rowFmt?.tone} title={rowFmt ? t('fmt.rule_hint', { rule: ruleText(rowFmt, formatCols, t) }) : undefined}
                style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false), ...(rowFmt ? TONE_STYLE[rowFmt.tone] : {}) }}
                className={`grid items-start border-b border-line text-sm ${rowPad(tbl.density)} ${onOpen ? 'cursor-pointer' : ''} ${on ? 'bg-accentSoft' : 'bg-card hover:bg-hover'}`}>
                {tbl.cols.map((c) => {
                  const p = pin(c, false);
                  const x = liveRules?.length ? fmtOf(r, c.id) : undefined;
                  const cf = x ? cellRule(liveRules, c.id, x.v, fmtNow, x.shown) : undefined;
                  return <div key={c.id} role="cell" data-col={c.id} data-fmt={cf?.tone} title={cf ? t('fmt.rule_hint', { rule: ruleText(cf, formatCols, t) }) : undefined}
                    className={`min-w-0 px-2 ${byId.get(c.id)?.multi ? 'py-1' : 'truncate'} ${p.className}`} style={{ ...p.style, ...(cf ? { ...TONE_STYLE[cf.tone], borderInlineStart: '3px solid currentColor' } : {}) }}>{byId.get(c.id)?.cell(r)}</div>;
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
