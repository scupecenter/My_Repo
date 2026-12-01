import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterColumnValues, type RecordFilters } from '@/api/registers';
import type { ChecklistSel } from '@/lib/registerChecklist';

/**
 * Grid Excel features, batch 2 (0.15.1651): the value checklist of one register-grid column, inside the header menu
 * (the AutoFilter of the spec, after the same checklist of the Site Master). The values come from the server - the top
 * 50 by count inside the current filters, the column's own condition left out - and the search box narrows the fetched
 * list on the client. Apply writes the selection into the filter tree; an empty selection (or every value back on)
 * clears the condition of the column.
 */
export function ColumnChecklist({ id, regKey, col, filters, sel, onApply }: {
  /** The grid column id (the test ids carry it). */
  id: string;
  regKey: string;
  /** The server column key (the sort whitelist: a field code, site_code, record_type or state). */
  col: string;
  filters: RecordFilters;
  /** The condition of the column as the filter tree carries it; null when the column is unfiltered. */
  sel: ChecklistSel | null;
  onApply: (s: ChecklistSel | null) => void;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [checked, setChecked] = useState<Set<string> | null>(null); // null: untouched (all on when unfiltered, else the condition of the column)
  const [blanks, setBlanks] = useState<boolean | null>(null);
  const values = useRegisterColumnValues(regKey, col, filters, true);
  const items = useMemo(() => values.data?.values ?? [], [values.data]);
  const vals = useMemo(() => items.filter((i) => i.value !== null).map((i) => i.value as string), [items]);
  const hasBlanks = items.some((i) => i.value === null);
  const cur = checked ?? new Set(sel ? sel.values : vals);
  const curBlanks = blanks ?? (sel ? sel.blanks : true);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? items.filter((i) => (i.value ?? t('registers.checklist_blanks')).toLowerCase().includes(needle)) : items;
  }, [items, q, t]);
  const flip = (v: string) => {
    const n = new Set(cur);
    if (!n.delete(v)) n.add(v);
    setChecked(n);
  };
  const apply = () => {
    const allOn = vals.every((v) => cur.has(v)) && (!hasBlanks || curBlanks);
    if (allOn || (!cur.size && !curBlanks)) onApply(null);
    else onApply({ values: vals.filter((v) => cur.has(v)), blanks: hasBlanks && curBlanks });
  };
  return (
    <div className="w-60 p-1" data-testid={`checklist-${id}`}>
      <div className="mb-1 px-2 pt-1 text-xs font-semibold text-mute">{t('registers.checklist_filter')}</div>
      <input
        type="search"
        className="input mb-1 w-full"
        data-testid={`checklist-search-${id}`}
        placeholder={t('registers.checklist_search')}
        aria-label={t('registers.checklist_search')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="max-h-56 overflow-y-auto">
        {values.isPending && <p className="px-2 py-1 text-sm text-mute">{t('common.loading')}</p>}
        {values.isError && <p className="px-2 py-1 text-sm text-lateInk" role="alert">{t('registers.checklist_none')}</p>}
        {shown.map((i, ix) => {
          const v = i.value;
          return v === null ? (
            <label key="__blanks" className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-hover">
              <input type="checkbox" data-testid={`checklist-blanks-${id}`} checked={curBlanks} onChange={(e) => setBlanks(e.target.checked)} />
              <span className="flex-1 truncate">{t('registers.checklist_blanks')}</span>
              <span className="text-xs text-mute">{i.count}</span>
            </label>
          ) : (
            <label key={v} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-hover">
              <input type="checkbox" data-testid={`checklist-val-${id}-${ix}`} checked={cur.has(v)} onChange={() => flip(v)} />
              <span className="flex-1 truncate">{v}</span>
              <span className="text-xs text-mute">{i.count}</span>
            </label>
          );
        })}
        {!values.isPending && !shown.length && <p className="px-2 py-1 text-sm text-mute">{t('registers.checklist_none')}</p>}
      </div>
      {values.data?.more && <p className="px-2 pt-1 text-xs text-mute">{t('registers.checklist_more')}</p>}
      <div className="mt-1 flex gap-2 border-t border-line pt-2">
        <button type="button" className="btn btn-accent flex-1 px-2 py-1 text-sm" data-testid={`checklist-apply-${id}`} onClick={apply}>
          {t('registers.checklist_apply')}
        </button>
        <button type="button" className="btn flex-1 px-2 py-1 text-sm" data-testid={`checklist-clear-${id}`} onClick={() => onApply(null)}>
          {t('registers.checklist_clear')}
        </button>
      </div>
    </div>
  );
}
