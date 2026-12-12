import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtTotal, TOTAL_FNS, type TotalFn } from '@/lib/columnTotals';
import {
  isPmoRegister, loadExportTotals, loadShownFns, pmoHeadline, saveExportTotals, saveShownFns,
  selectionTotals, serverFigure, type ServerTotals, type TotalsColumn,
} from '@/lib/selectionTotals';
import { useExtra } from '@/lib/uiExtras';

/**
 * C3-4: the live status bar of the selection (sum / average / count / min / max), at the foot of
 * a register grid. It follows the `totals_row` device switch (Settings > Screens > Interface >
 * On this device), the same switch as the totals row. Its figures are local: computed over the
 * selected rows of the loaded page only, and the bar says so. The server total over the whole
 * filtered set is shown beside it when the server answers, named as the reference figure; on a
 * PMO register (risks, benefits, contracts) the bar also names the headline total and states
 * that the server figure, not this local one, is the PMO decision reference. On a small screen
 * the bar is compact: count and sum only.
 */
export function SelectionStatusBar({ registerKey, columns, rows, loaded, filtered, server }: {
  registerKey: string;
  /** The columns this reader may see (a column without a view right never reaches the bar). */
  columns: TotalsColumn[];
  /** The selected rows (of the loaded page). */
  rows: readonly { data: Record<string, unknown> }[];
  loaded: number;
  filtered: number;
  /** The server totals over the filtered set, when the server answered; null while it has not. */
  server?: ServerTotals | null;
}) {
  const { t, i18n } = useTranslation();
  const on = useExtra('totals_row');
  const [shown, setShown] = useState<TotalFn[]>(loadShownFns);
  const [exportTotals, setExportTotals] = useState<boolean>(loadExportTotals);
  if (!on || !rows.length) return null;
  const totals = selectionTotals(rows, columns, shown).filter((c) => c.filled > 0 || c.fns.count !== undefined);
  const pmo = isPmoRegister(registerKey) ? pmoHeadline(registerKey, rows, columns) : null;
  const pmoServer = pmo?.code ? serverFigure(server, pmo.code, 'sum') : undefined;
  const toggleFn = (f: TotalFn) => {
    const next = shown.includes(f) ? shown.filter((x) => x !== f) : [...shown, f];
    if (!next.length) return; // at least one function stays on
    setShown(next); saveShownFns(next);
  };
  return (
    <div
      role="status" aria-live="polite" data-testid="selection-status-bar"
      className="card mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm"
    >
      <span className="font-semibold" data-testid="status-bar-scope">
        {t('totals.bar_local', { count: rows.length, loaded })}
      </span>
      {pmo && (
        <span data-testid="status-bar-pmo" className="font-semibold">
          {t(`totals.pmo_${pmo.kind}`)}: <span className="tabular-nums">{fmtTotal(pmo.sum, i18n.language)}</span>
          {' · '}{t('totals.count')} <span className="tabular-nums">{fmtTotal(pmo.count, i18n.language)}</span>
          {pmo.avg !== null && (
            <span className="hidden sm:inline">{' · '}{t('totals.avg')} <span className="tabular-nums">{fmtTotal(pmo.avg, i18n.language)}</span></span>
          )}
        </span>
      )}
      {totals.map((c) => (
        <span key={c.code} data-testid={`status-bar-col-${c.code}`} className="flex flex-wrap items-center gap-x-2">
          <span className="text-mute">{c.label}</span>
          {TOTAL_FNS.filter((f) => c.fns[f] !== undefined).map((f) => (
            <span key={f} data-testid={`status-bar-${c.code}-${f}`} className={f === 'sum' || f === 'count' ? '' : 'hidden sm:inline'}>
              {t(`totals.${f}`)} <b className="tabular-nums">{fmtTotal(c.fns[f] ?? null, i18n.language)}</b>
              {serverFigure(server, c.code, f) !== undefined && (
                <span className="text-mute" data-testid={`status-bar-${c.code}-${f}-server`}>
                  {' '}({t('totals.bar_server_short')} <span className="tabular-nums">{fmtTotal(serverFigure(server, c.code, f) ?? null, i18n.language)}</span>)
                </span>
              )}
            </span>
          ))}
        </span>
      ))}
      <span className="w-full text-xs text-mute" data-testid="status-bar-reference">
        {pmo
          ? t('totals.bar_pmo_reference', { filtered })
          : t('totals.bar_reference', { filtered })}
        {pmo && pmoServer !== undefined && (
          <> {t('totals.bar_pmo_server', { value: fmtTotal(pmoServer, i18n.language) })}</>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-x-3 text-xs" data-testid="status-bar-settings">
        <span className="text-mute">{t('totals.bar_show')}</span>
        {TOTAL_FNS.map((f) => (
          <label key={f} className="flex items-center gap-1">
            <input type="checkbox" data-testid={`status-bar-fn-${f}`} checked={shown.includes(f)} onChange={() => toggleFn(f)} />
            {t(`totals.${f}`)}
          </label>
        ))}
        <label className="flex items-center gap-1">
          <input
            type="checkbox" data-testid="status-bar-export-totals" checked={exportTotals}
            onChange={(e) => { setExportTotals(e.target.checked); saveExportTotals(e.target.checked); }}
          />
          {t('totals.bar_export')}
        </label>
      </span>
    </div>
  );
}
