import { useTranslation } from 'react-i18next';
import { useGridNumFmt } from '@/api/dashNumberFormat';
import type { RegisterTotals } from '@/api/registers';

/** Grid Excel b3 (0.15.3016): the totals row of a register grid, shown under the table while the person turned it on (Layout panel, this device)
 * and the screen switch `grid_menus.totals` is on. One cell per number column shown: the sum, with the average and the count of filled cells
 * in the tip. The count of filtered rows is the line of TableCount above; blank columns stay out. Read only. */
export function RegisterTotalsRow({ cols, data, loading }: { cols: { id: string; label: string }[]; data: RegisterTotals | undefined; loading: boolean }) {
  const { t } = useTranslation();
  const nf = { format: useGridNumFmt() }; // the one number format (dash_number_format)
  if (!cols.length) return null;
  return (
    <div className="card mt-2 flex flex-wrap items-center gap-x-6 gap-y-1 p-2 text-sm" data-testid="register-totals" role="group" aria-label={t('gridx.totals_title')} aria-busy={loading}>
      <span className="font-semibold">{t('gridx.totals_title')}</span>
      {cols.map((c) => {
        const x = data?.cols[c.id];
        const tip = x ? t('gridx.totals_tip', { avg: x.avg === null ? '-' : nf.format(x.avg), count: x.count }) : undefined;
        return (
          <span key={c.id} data-testid={`register-total-${c.id}`} title={tip}>
            <span className="text-mute">{c.label}: </span>
            <span className="tnum font-medium">{x && x.sum !== null ? nf.format(x.sum) : '-'}</span>
          </span>
        );
      })}
    </div>
  );
}
