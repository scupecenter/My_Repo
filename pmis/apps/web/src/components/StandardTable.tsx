import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import type { ColDef } from '@/lib/tablePrefs';
import { LayoutPanel } from '@/components/LayoutPanel';
import { ColumnMenu, HeaderRow, pin, rowPad, SelectBox, SEL_W, totalWidth, tracks, useTablePrefs } from './TableKit';
import { copyRowsAsTable, displayAttrs, ExportCsvButton, SearchBox, TableCount, TableToolbar, type TableNoun } from './TableStandard';
import { useUiFeatures } from '@/api/uiFeatures';
import { useToast } from '@/components/Toast';
import { Tip } from '@/components/Tip';
import { cellRule, rowRule, TONE_STYLE } from '@/lib/condFormat';
import type { FormatCol } from '@/components/FormatRulesEditor';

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
  /** the number of the cell: the column is summed in the summary row and a formatting rule can compare it */
  num?: (r: T) => number | null;
  /** the table can be grouped by this column (its text is the group) */
  group?: boolean;
};


export function StandardTable<T>({ screen, testid, cols, rows, rowId, rowTestId, rowAttrs, views, filter, rowExpand, headTestId, noun = 'items', loading, error, onRetry, empty, onOpen, activeId, extra, primary, more, exportName, query, onQuery, searchTestId, hasMore, onMore, loadingMore, total, bulk, children }: {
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
  /** actions for the selected rows (a bulk edit); shown in the toolbar while rows are selected, `done` clears the selection */
  bulk?: (rows: T[], done: () => void) => ReactNode;
  /** content under the toolbar (summaries) */
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const feat = useUiFeatures().table_features;
  const [groupBy, setGroupBy] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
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
  const gcol = feat.group_by && groupBy ? byId.get(groupBy) : undefined;
  const view = useMemo(() => {
    if (!gcol?.group) return shown;
    const rank = new Map<string, number>();
    shown.forEach((r) => { const k = gcol.text(r); if (!rank.has(k)) rank.set(k, rank.size); });
    return [...shown].sort((a, b) => rank.get(gcol.text(a))! - rank.get(gcol.text(b))!);
  }, [shown, gcol]);
  const formatCols: FormatCol[] = feat.cond_format ? cols.filter((c) => !c.action).map((c) => ({ id: c.id, label: c.label, kind: c.num ? 'number' : 'text' })) : [];
  const liveRules = feat.cond_format ? tbl.rules?.filter((r) => formatCols.some((c) => c.id === r.col)) : undefined;
  const fmtNow = new Date();
  const valueOf = (r: T, id: string) => { const c = byId.get(id); return c ? { v: c.num ? c.num(r) : c.text(r), shown: c.text(r) } : { v: undefined, shown: undefined }; };
  const sel = feat.export_selected || feat.copy_table;
  const idsShown = view.map(rowId);
  const allOn = idsShown.length > 0 && idsShown.every((i) => picked.has(i));
  const chosen = picked.size ? view.filter((r) => picked.has(rowId(r))) : view;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const copyTable = async () => {
    const head = exportCols.map((c) => c.label);
    const body = chosen.map((r) => exportCols.map((c) => c.text(r)));
    try {
      await copyRowsAsTable(head, body);
      toast(t('tstd.table_copied', { count: body.length }));
    } catch { toast(t('tstd.table_copy_failed'), 'err'); }
  };
  const sums = cols.map((c) => (c.num ? chosen.reduce((a, r) => a + (c.num!(r) ?? 0), 0) : null));
  const hasSums = feat.summary_row && sums.some((x) => x !== null);
  const exportCols = tbl.cols.map((c) => byId.get(c.id)).filter((c): c is StdCol<T> => !!c && !c.action);
  const bar = (
    <TableToolbar testid={`${testid}-toolbar`} kind="grid"
      views={views}
      filter={filter}
      search={<SearchBox value={q} onChange={setQ} testid={searchTestId ?? `${testid}-search`} placeholder={t('tstd.search_table')} />}
      extra={<>{extra}{feat.group_by && cols.some((c) => c.group) && (
        <select className="input w-auto" data-testid={`${testid}-group-by`} aria-label={t('tstd.group_by')} value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
          <option value="">{t('tstd.group_none')}</option>
          {cols.filter((c) => c.group).map((c) => <option key={c.id} value={c.id}>{t('tstd.group_by_col', { col: c.label })}</option>)}
        </select>)}</>}
      count={<TableCount testid={`${testid}-count`} noun={noun} total={total ?? rows.length} filtered={needle ? shown.length : total ?? rows.length} active={!!q.trim()} onClear={() => setQ('')} />}
      primary={primary}
      layout={<LayoutPanel testid={`${testid}-layout`} table={tbl} formatCols={formatCols} />}
      columns={<ColumnMenu density={false} api={tbl} label={label} />}
      exporter={<ExportCsvButton testid={`${testid}-export`} name={exportName} head={exportCols.map((c) => c.label)} rows={() => view.map((r) => exportCols.map((c) => c.text(r)))} />}
      more={<>
        {bulk && picked.size > 0 && bulk(view.filter((r) => picked.has(rowId(r))), () => setPicked(new Set()))}
        {feat.export_selected && <ExportCsvButton testid={`${testid}-export-selected`} name={`${exportName}-selected`} label={t('tstd.export_selected')} disabled={!picked.size} head={exportCols.map((c) => c.label)} rows={() => chosen.map((r) => exportCols.map((c) => c.text(r)))} />}
        {feat.copy_table && <Tip text={t('tstd.copy_table')}><button type="button" className="btn" data-testid={`${testid}-copy-table`} aria-label={t('tstd.copy_table')} onClick={copyTable}><Copy size={16} /></button></Tip>}
        {more}
      </>} />
  );
  if (error) return <>{bar}<ErrorState onRetry={onRetry} /></>;
  if (loading) return <>{bar}<LoadingSkeleton /></>;
  return (
    <div data-testid={testid}>
      {bar}
      {children}
      <div className="card overflow-x-auto" role="table" aria-label={testid} {...displayAttrs(tbl.display)}>
        <HeaderRow api={tbl} label={label} select={sel ? { checked: allOn, indeterminate: picked.size > 0 && !allOn, onChange: () => setPicked(allOn ? new Set() : new Set(idsShown)), label: t('tstd.select_all'), testid: `${testid}-select-all` } : undefined} testid={`${testid}-head`} colTestId={headTestId} />
        <div role="rowgroup" data-testid={`${testid}-body`}>
          {view.map((r, ix) => {
            const id = rowId(r), on = id === activeId, rr = liveRules?.length ? rowRule(liveRules, (col) => valueOf(r, col), fmtNow) : undefined;
            const gk = gcol?.group ? gcol.text(r) : null;
            const head = gk !== null && (ix === 0 || gcol!.text(view[ix - 1]!) !== gk);
            return (
              <Fragment key={id}>
              {head && <div role="row" className="grid border-b border-line bg-hover text-sm font-semibold" data-testid={`${testid}-group-${gk}`} style={{ minWidth: totalWidth(tbl.cols, sel) }}>
                <div role="cell" className="px-2 py-1">{gk || '—'} <span className="chip ms-2 font-normal">{view.filter((x) => gcol!.text(x) === gk).length}</span></div></div>}
              <div role="row" tabIndex={onOpen ? 0 : undefined} data-testid={rowTestId ? rowTestId(r) : `${testid}-row-${id}`} aria-selected={onOpen ? on : undefined} {...rowAttrs?.(r)}
                onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } : undefined}
                style={{ gridTemplateColumns: tracks(tbl.cols, sel), minWidth: totalWidth(tbl.cols, sel), ...(rr ? TONE_STYLE[rr.tone] : {}) }}
                className={`grid items-start border-b border-line text-sm ${rowPad(tbl.density)} ${onOpen ? 'cursor-pointer' : ''} ${on ? 'bg-accentSoft' : rr ? '' : 'bg-card hover:bg-hover'}`}>
                {sel && <div role="cell" className="flex items-center justify-center px-2"><SelectBox checked={picked.has(id)} onChange={() => toggle(id)} label={t('tstd.select_row')} testid={`${testid}-select-${id}`} /></div>}
                {tbl.cols.map((c) => {
                  const p = pin(c, sel);
                  const cr = liveRules?.length ? (() => { const x = valueOf(r, c.id); return cellRule(liveRules, c.id, x.v, fmtNow, x.shown); })() : undefined;
                  return <div key={c.id} role="cell" data-col={c.id} className={`min-w-0 px-2 ${byId.get(c.id)?.multi ? 'py-1' : 'truncate'} ${p.className}`} style={{ ...p.style, ...(cr && cr.scope === 'cell' ? TONE_STYLE[cr.tone] : {}) }}>{byId.get(c.id)?.cell(r)}</div>;
                })}
              </div>
              {rowExpand?.(r)}
              </Fragment>
            );
          })}
          {hasSums && (
            <div role="row" className="grid border-b border-line bg-hover text-sm font-semibold" data-testid={`${testid}-summary`} style={{ gridTemplateColumns: tracks(tbl.cols, sel), minWidth: totalWidth(tbl.cols, sel) }}>
              {sel && <div role="cell" style={{ width: SEL_W }} />}
              {tbl.cols.map((c, i) => { const k = cols.findIndex((x) => x.id === c.id); return <div key={c.id} role="cell" className="px-2 py-1" data-testid={sums[k] !== null && sums[k] !== undefined ? `${testid}-sum-${c.id}` : undefined}>{i === 0 && sums[k] === null ? t('tstd.summary_total', { count: chosen.length }) : sums[k] !== null && sums[k] !== undefined ? sums[k]!.toLocaleString(i18n.language) : ''}</div>; })}
            </div>
          )}
        </div>
      </div>
      {!view.length && <EmptyState title={empty ?? t('tstd.empty')} testid={`${testid}-empty`} />}
      {hasMore && <div className="mt-3 text-center"><button className="btn" data-testid={`${testid}-more`} disabled={loadingMore} onClick={onMore}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
