import { SlidersHorizontal, X } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * One filter field (DS-9): the label is always above the control, the control fills its grid cell, and a hint goes in the tooltip.
 * The control keeps its own test id and handlers; this only lays it out.
 */
export function FilterField({ label, hint, children, testId }: { label: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold" title={hint} data-testid={testId}>
      <span>{label}</span>
      <span className="block min-w-0 font-normal [&>*]:w-full">{children}</span>
    </label>
  );
}

/**
 * The filter grid (DS-9): fixed columns (1 on a phone, 2 on a tablet, 4 on a desktop), logical start-to-end order so it reads the same in Arabic (RTL).
 * Primary fields are always shown. Secondary fields sit behind "More" (hidden by style, never removed, so they still work and are still found by tests and the keyboard
 * once opened). On a phone the whole grid is a bottom sheet opened by a "Filters" button.
 */
export function FilterGrid({ primary, secondary, extra, testId }: { primary: ReactNode; secondary?: ReactNode; extra?: ReactNode; testId?: string }) {
  const { t } = useTranslation();
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState(false);
  const id = useId();
  return (
    <div className="min-w-0 flex-1 basis-full sm:basis-0" data-testid={testId}>
      <button type="button" className="btn sm:hidden" data-testid="filter-sheet-open" aria-expanded={sheet} aria-controls={id} onClick={() => setSheet(true)}>
        <SlidersHorizontal size={14} aria-hidden />{t('filterField.filters')}
      </button>
      <div
        id={id}
        data-sheet={sheet ? 'open' : 'closed'}
        className={`${sheet ? 'fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-auto rounded-t-xl border border-line bg-surface p-4 shadow-2xl' : 'hidden'} sm:static sm:z-auto sm:block sm:max-h-none sm:overflow-visible sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none`}
        role={sheet ? 'dialog' : undefined}
        aria-label={t('filterField.filters')}
      >
        {sheet && (
          <div className="mb-3 flex items-center justify-between sm:hidden">
            <b>{t('filterField.filters')}</b>
            <button type="button" className="btn" data-testid="filter-sheet-close" aria-label={t('filterField.close')} onClick={() => setSheet(false)}><X size={14} aria-hidden /></button>
          </div>
        )}
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {primary}
          {secondary && <div className={`${more ? 'contents' : 'hidden'}`} data-testid="filter-secondary">{secondary}</div>}
          {extra}
          {secondary && (
            <button type="button" className="btn justify-self-start" data-testid="filter-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
              {more ? t('filterField.fewer') : t('filterField.more')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export type FilterPill = { key: string; label: string; onRemove: () => void };

/**
 * The applied filters as removable pills with their count and "Clear all" (LI-5). It reads the screen's existing filter state through the pills it is given;
 * it changes no filter by itself and shows nothing when no filter is applied.
 */
export function FilterPills({ pills, onClearAll }: { pills: FilterPill[]; onClearAll: () => void }) {
  const { t } = useTranslation();
  if (pills.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm print:hidden" role="group" aria-label={t('filterField.applied', { count: pills.length })} data-testid="filter-pills">
      <span className="text-mute" data-testid="filter-pills-count">{t('filterField.applied', { count: pills.length })}</span>
      {pills.map((p) => (
        <span key={p.key} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5" data-testid={`filter-pill-${p.key}`}>
          {p.label}
          <button type="button" className="rounded-full p-0.5 hover:bg-line" aria-label={t('filterField.remove', { name: p.label })} data-testid={`filter-pill-remove-${p.key}`} onClick={p.onRemove}><X size={12} aria-hidden /></button>
        </span>
      ))}
      <button type="button" className="underline" data-testid="filter-pills-clear" onClick={onClearAll}>{t('filterField.clear_all')}</button>
    </div>
  );
}
