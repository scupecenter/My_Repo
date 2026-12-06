import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { computeTotal, fmtTotal, TOTAL_FNS, type TotalFn } from '@/lib/columnTotals';
import { loadPref, savePref } from '@/lib/localPref';

/** The foot of one numeric column (item 1): a choice of sum, average, count, min or max kept per person and column, and the figure over `values`. Shared by the Grid view, the wide table and any grid with numeric columns. */
export function TotalCell({ storeKey, col, label, values }: { storeKey: string; col: string; label: string; values: readonly (number | null | undefined)[] }) {
  const { t, i18n } = useTranslation();
  const k = `pmis.totals.${storeKey}.${col}`;
  const [fn, setFn] = useState<TotalFn>(() => { const v = loadPref<string>(k, 'sum'); return (TOTAL_FNS as readonly string[]).includes(v) ? (v as TotalFn) : 'sum'; });
  const n = computeTotal(values, fn);
  return (
    <div className="flex items-center gap-1 whitespace-nowrap" data-testid={`totals-cell-${col}`}>
      <select className="input w-auto px-1 py-0 text-xs" aria-label={t('totals.fn_for', { col: label })} data-testid={`totals-fn-${col}`} value={fn}
        onChange={(e) => { const v = e.target.value as TotalFn; setFn(v); savePref(k, v); }}>
        {TOTAL_FNS.map((f) => <option key={f} value={f}>{t(`totals.${f}`)}</option>)}
      </select>
      <span className="font-semibold tabular-nums" data-testid={`totals-value-${col}`} data-fn={fn}>{fmtTotal(n, i18n.language)}</span>
    </div>
  );
}
