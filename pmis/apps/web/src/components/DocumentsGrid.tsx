import { LoadingSkeleton } from './States';
import { AlertTriangle, CheckCircle2, Circle, Clock, Lock, Minus, MinusCircle, PlayCircle, XCircle } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { GRID_STATUSES, useDocsGrid, useDocsGridView, useMarkNotRequired, type GridColumn, type GridRow, type GridStatus } from '@/api/docsGrid';
import { importLocalViews, useDefaultViewOps, useSavedViewOps, useSavedViews, type SavedView } from '@/api/views';
import { useQueryClient } from '@tanstack/react-query';
import { SavedViews } from './SavedViews';
import { useToast } from './Toast';
import { gxRow, pin, rowPad, totalWidth, tracks } from './TableKit';
import { WideTotalCell, type WideTotals } from './WideTable';
import { useExtra } from '@/lib/uiExtras';
import { useTableDisplayDefaults } from '@/api/display';
import { useVirtualRows } from './useVirtual';
import { DateInput } from '@/components/DateInput';
import { Select } from '@/components/ui/Select';

/** Status colour, icon and label of a grid cell: the icon carries the meaning too, so the colour is never the only cue. */
const LOOK: Record<GridStatus, { tone: string; Icon: typeof Circle }> = {
  approved: { tone: 'bg-doneBg text-doneInk', Icon: CheckCircle2 },
  pending: { tone: 'bg-waitBg text-waitInk', Icon: Clock },
  missing: { tone: 'bg-lockBg text-lockInk', Icon: Circle },
  expired: { tone: 'bg-lateBg text-lateInk', Icon: AlertTriangle },
  rejected: { tone: 'bg-lateBg text-lateInk', Icon: XCircle },
  not_required: { tone: 'bg-card2 text-mute', Icon: MinusCircle },
  generatable: { tone: 'bg-openBg text-openInk', Icon: PlayCircle },
  blocked: { tone: 'bg-lockBg text-lockInk', Icon: Lock },
  not_applicable: { tone: 'bg-card2 text-mute', Icon: Minus },
};

/** The saved views screen of this grid (U-14, migration 3990), the name of the person's own column view and the one-time import key of the old column set. */
const DOCS_GRID_SCREEN = 'documents-grid';
const MY_COLUMNS = 'My columns';
type GridViewValue = { site_code: string; status: string; from: string; to: string; cols: string[] };
const GRID_EMPTY: GridViewValue = { site_code: '', status: '', from: '', to: '', cols: [] };

/**
 * The documents grid (contract 0.15.14, migration 0097): sites in rows, document types in columns, one status per cell. Paste many Site IDs,
 * filter by cell status and upload dates, choose the visible columns (a saved view, like every list: U-14), and mark a document not required for one site with a reason.
 */
export function DocumentsGrid() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const pad = rowPad(useTableDisplayDefaults().density); // Settings > Display density, as every other grid
  const [paste, setPaste] = useState('');
  const [status, setStatus] = useState<GridStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [draft, setDraft] = useState<string[] | null>(null);
  const [savedCols, setSavedCols] = useState<string[] | null>(null); // the column set last saved or applied from a view: the draft is only dirty against it
  const [open, setOpen] = useState<{ row: GridRow; col: GridColumn } | null>(null);
  const [reason, setReason] = useState('');
  const view = useDocsGridView();
  const qc = useQueryClient();
  const views = useSavedViews(DOCS_GRID_SCREEN);
  const viewOps = useSavedViewOps(DOCS_GRID_SCREEN);
  const defOps = useDefaultViewOps();
  const imported = useRef(false);
  const mark = useMarkNotRequired();
  const g = useDocsGrid({ site_code: paste || undefined, status: status || undefined, uploaded_from: from || undefined, uploaded_to: to || undefined });
  const pages = g.data?.pages ?? [];
  const columns = pages[0]?.columns ?? [];
  const rows = pages.flatMap((p) => p.rows);
  const saved = useMemo(() => view.data ?? [], [view.data]);
  const vr = useVirtualRows(rows.length);   // N-022: only the rows near the viewport render once the grid is long
  // the totals row (display extra `totals_row`): per document column the count of approved cells (sum), over the rows loaded in the grid
  const showTotals = useExtra('totals_row');
  const totals: WideTotals<GridRow> = { storeKey: 'docs-grid', numeric: () => true, value: (code, r) => (r.cells[code]?.status === 'approved' ? 1 : 0) };
  const chosen = draft ?? saved;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(savedCols);
  const viewValue: GridViewValue = { site_code: paste, status, from, to, cols: draft ?? [] };
  // First use after U-14: the old per-person column set becomes the person's first view, once (idempotent on the server per local id).
  useEffect(() => {
    if (imported.current || !views.isSuccess || !view.isSuccess || saved.length === 0 || views.data.items.length > 0) return;
    imported.current = true;
    void importLocalViews(DOCS_GRID_SCREEN, [{ id: 'documents-grid-columns', name: MY_COLUMNS, filter: { ...GRID_EMPTY, cols: saved } }])
      .then((r) => { const v = r.items[0]; if (v) defOps.set.mutate(v.id); void qc.invalidateQueries({ queryKey: ['saved-views', DOCS_GRID_SCREEN] }); })
      .catch(() => { imported.current = false; });
  }, [views.isSuccess, views.data, view.isSuccess, saved, defOps.set, qc]);
  // Save columns: update the person's "My columns" view (or create it as their default), keeping the filters as they are now.
  const saveColumns = (cols: string[], ok: () => void, bad: () => void) => {
    const mine: SavedView | undefined = (views.data?.items ?? []).find((v) => v.can_edit && v.name === MY_COLUMNS);
    const filters = { ...viewValue, cols };
    if (mine) viewOps.update.mutate({ view: mine, patch: { filters } }, { onSuccess: ok, onError: bad });
    else viewOps.create.mutate({ name: MY_COLUMNS, filters }, { onSuccess: (v) => { defOps.set.mutate(v.id); ok(); }, onError: bad });
  };
  const savingColumns = viewOps.create.isPending || viewOps.update.isPending;
  const visible = columns.filter((c) => chosen.length === 0 || chosen.includes(c.doc_code));
  // one track per column: the pinned site column, then every visible document type
  const cols = [{ id: 'site', px: 220, pinned: true }, ...visible.map((c) => ({ id: c.doc_code, px: 150 }))];
  const frozen = pin(cols[0]!, false, cols);
  const name = (c: GridColumn) => (i18n.language === 'ar' && c.name_ar) || c.name_en;
  const label = (s: GridStatus) => t(`docsGrid.status_values.${s}`);
  const toggleCol = (code: string) => {
    const base = draft ?? (saved.length ? saved : columns.map((c) => c.doc_code));
    setDraft(base.includes(code) ? base.filter((x) => x !== code) : [...base, code]);
  };
  const submitMark = () => {
    if (!open || reason.trim().length < 3) return;
    mark.mutate({ site_id: open.row.site_id, doc_code: open.col.doc_code, reason: reason.trim() }, {
      onSuccess: () => { toast(t('docsGrid.mark_done')); setOpen(null); setReason(''); },
      onError: (e) => toast(e instanceof ApiError && e.status === 403 ? t('docsGrid.forbidden') : t('docsGrid.error'), 'err'),
    });
  };
  const cellOpen = open ? open.row.cells[open.col.doc_code] : undefined;
  const canMark = !!cellOpen && cellOpen.status !== 'not_required' && cellOpen.status !== 'not_applicable';
  return (
    <section data-testid="docs-grid" aria-label={t('docsGrid.title')} className="space-y-3">
      <SavedViews<GridViewValue> screen={DOCS_GRID_SCREEN} value={viewValue} empty={GRID_EMPTY}
        onApply={(v) => { setPaste(v.site_code ?? ''); setStatus((v.status ?? '') as GridStatus | ''); setFrom(v.from ?? ''); setTo(v.to ?? ''); const c = Array.isArray(v.cols) && v.cols.length ? v.cols : null; setDraft(c); setSavedCols(c); }} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1 text-sm">{t('docsGrid.paste')}
          <textarea className="input mt-1 h-16 w-full font-mono" data-testid="docs-grid-paste" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <span className="text-xs text-mute">{t('docsGrid.paste_hint')}</span></label>
        <label className="text-sm">{t('docsGrid.status')}
          <Select className="input mt-1" data-testid="docs-grid-status" value={status} onChange={(e) => setStatus(e.target.value as GridStatus | '')}>
            <option value="">{t('docsGrid.all_statuses')}</option>
            {GRID_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </Select></label>
        <label className="text-sm">{t('docsGrid.from')}<DateInput className="input mt-1" data-testid="docs-grid-from" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm">{t('docsGrid.to')}<DateInput className="input mt-1" data-testid="docs-grid-to" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <details className="card p-2 text-sm" data-testid="docs-grid-columns">
        <summary className="cursor-pointer">{t('docsGrid.columns')}</summary>
        <div className="mt-2 flex flex-wrap gap-3">
          {columns.map((c) => (
            <label key={c.doc_code} className="flex items-center gap-1">
              <input type="checkbox" data-testid={`docs-grid-col-${c.doc_code}`} checked={chosen.length === 0 || chosen.includes(c.doc_code)} onChange={() => toggleCol(c.doc_code)} />
              {name(c)}
            </label>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <UnsavedGuard scope="inline" dirty={dirty} label={t('docsGrid.save_columns')} onSave={() => new Promise<boolean>((res) => saveColumns(draft ?? [], () => { toast(t('docsGrid.columns_saved')); setSavedCols(draft ?? []); res(true); }, () => res(false)))} />
          <button type="button" className="btn btn-accent" data-testid="docs-grid-save-columns" disabled={savingColumns || !dirty}
            onClick={() => saveColumns(draft ?? [], () => { toast(t('docsGrid.columns_saved')); setSavedCols(draft ?? []); }, () => toast(t('docsGrid.error'), 'err'))}>{t('docsGrid.save_columns')}</button>
          <button type="button" className="btn" onClick={() => setDraft([])}>{t('docsGrid.show_all')}</button>
        </div>
      </details>
      {g.isError && <p role="alert" className="text-lateInk" data-testid="docs-grid-error">{g.error instanceof ApiError && g.error.status === 403 ? t('docsGrid.forbidden') : t('docsGrid.error')}</p>}
      {g.isLoading ? <LoadingSkeleton rows={4} testid="docs-grid-loading" /> : (
        <div className="card overflow-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent" style={{ maxHeight: '70vh' }} onScroll={vr.onScroll} role="region" tabIndex={0} aria-label={t('docsGrid.title')}>
          {/* N-019: the grid is laid out by TableKit's tracks (one column track per document type), the site column is pinned */}
          <div role="table" aria-label={t('docsGrid.title')} aria-rowcount={rows.length + 1} className="text-sm" style={{ minWidth: totalWidth(cols, false) }} data-testid="docs-grid-table">
            <div role="row" className="gx-head sticky top-0 z-sticky-hi grid items-center text-mute" style={{ gridTemplateColumns: tracks(cols, false) }}>
              <div role="columnheader" className={`bg-inherit px-2 ${pad} text-start ${frozen.className}`} style={frozen.style}>{t('docsGrid.site')}</div>
              {visible.map((c) => <div key={c.doc_code} role="columnheader" className={`truncate whitespace-nowrap px-2 ${pad} text-start`} title={c.group_label}>{name(c)}</div>)}
            </div>
            <div role="rowgroup">
              {vr.padTop > 0 && <div aria-hidden="true" style={{ height: vr.padTop }} />}
              {rows.slice(vr.start, vr.end).map((r, i) => (
                <div key={r.site_id} role="row" data-ctx {...gxRow(vr.start + i)} style={{ gridTemplateColumns: tracks(cols, false), ...(vr.on ? { height: vr.rowH } : {}) }} className="gx-row grid items-center border-t border-line" data-testid={`docs-grid-row-${r.site_code}`}>
                  <div role="rowheader" className={`flex items-baseline gap-2 overflow-hidden bg-inherit px-2 ${pad} text-start font-mono ${frozen.className}`} style={frozen.style}>{r.site_code}{r.site_name ? <span className="truncate font-sans text-mute">{r.site_name}</span> : null}</div>
                  {visible.map((c) => {
                    const cell = r.cells[c.doc_code];
                    if (!cell) return <div key={c.doc_code} role="cell" className={`px-1 ${pad}`} />;
                    const { tone, Icon } = LOOK[cell.status];
                    return (
                      <div key={c.doc_code} role="cell" className={`px-1 ${pad}`}>
                        <button type="button" data-testid={`docs-grid-cell-${r.site_code}-${c.doc_code}`} data-status={cell.status}
                          onClick={() => { setOpen({ row: r, col: c }); setReason(''); }}
                          className={`chip ${tone} inline-flex items-center gap-1`} title={cell.reason ?? label(cell.status)}>
                          <Icon size={12} aria-hidden="true" />{label(cell.status)}{cell.files > 0 ? ` (${cell.files})` : ''}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
              {vr.padBottom > 0 && <div aria-hidden="true" style={{ height: vr.padBottom }} />}
              {g.isSuccess && rows.length === 0 && <p className="p-4 text-mute" data-testid="docs-grid-empty">{t('docsGrid.empty')}</p>}
            </div>
            {showTotals && visible.length > 0 && rows.length > 0 && (
              <div role="rowgroup" className="sticky bottom-0 z-sticky-hi border-t-2 border-line bg-card" data-testid="docs-grid-totals">
                <div role="row" className="grid items-center" style={{ gridTemplateColumns: tracks(cols, false) }}>
                  <div role="rowheader" className={`bg-card px-2 ${pad} text-end text-xs font-semibold text-mute ${frozen.className}`} style={frozen.style} title={t('totals.of_rows', { count: rows.length })}>{t('totals.label')}</div>
                  {visible.map((c) => (
                    <div key={c.doc_code} role="cell" data-col={c.doc_code} className={`min-w-0 overflow-hidden px-1 ${pad}`}>
                      <WideTotalCell col={c.doc_code} label={name(c)} rows={rows} totals={totals} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {g.hasNextPage && (
        <button type="button" className="btn" data-testid="docs-grid-more" disabled={g.isFetchingNextPage} onClick={() => void g.fetchNextPage()}>{t('docsGrid.load_more')}</button>
      )}
      {open && cellOpen && (
        <aside role="dialog" aria-modal="false" aria-label={t('docsGrid.cell_title')} className="card space-y-2 p-3 text-sm" data-testid="docs-grid-panel">
          <p><span className="font-mono">{open.row.site_code}</span> · {name(open.col)} · <strong>{label(cellOpen.status)}</strong></p>
          {cellOpen.reason && <p className="text-mute">{cellOpen.reason}</p>}
          {!open.row.download_allowed && <p className="text-mute">{t('docsGrid.download_denied')}</p>}
          {canMark && (
            <div className="space-y-2">
              <label className="block">{t('docsGrid.reason')}
                <input className="input mt-1 w-full" data-testid="docs-grid-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('docsGrid.reason_hint')} />
              </label>
              <button type="button" className="btn btn-accent" data-testid="docs-grid-mark" disabled={mark.isPending || reason.trim().length < 3} onClick={submitMark}>{t('docsGrid.mark_not_required')}</button>
            </div>
          )}
          <button type="button" className="btn" onClick={() => setOpen(null)}>{t('docsGrid.close')}</button>
        </aside>
      )}
    </section>
  );
}
