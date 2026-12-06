import { useTranslation } from 'react-i18next';
import type { RegisterTotals } from '@/api/registers';
import { useGridNumFmt } from '@/api/dashNumberFormat';
import { pin, tracks } from './TableKit';

/** Grid Excel b3: the totals row of the register list grid, column-aligned under the columns (the wide layout keeps the RegisterTotalsRow strip).
 * Shown while the person turned the row on (Layout panel, this device) and the screen switch `grid_menus.totals` is on. The first cell carries
 * the filtered row count (the number TableCount already shows); each visible number column carries its sum, with the average and the count of
 * filled cells in the tip; non-numeric columns stay blank. Numbers follow the one number format (dash_number_format). Read only. */
export function RegisterTotalsBar({ cols, data, loading, count, width }: {
  cols: { id: string; px: number; pinned?: boolean }[];
  data: RegisterTotals | undefined;
  loading: boolean;
  /** the filtered row count, shown in the first cell */
  count: number;
  /** totalWidth(tbl.cols, true), so the bar lines up with the rows */
  width: number;
}) {
  const { t } = useTranslation();
  const fmt = useGridNumFmt();
  return (
    <div
      data-testid="register-totals-bar"
      role="row"
      aria-label={t('gridx.totals_title')}
      aria-busy={loading}
      className="sticky bottom-0 z-10 grid w-full items-center border-t-2 border-line bg-card2 text-sm font-medium"
      style={{ gridTemplateColumns: tracks(cols, true), minWidth: width }}
    >
      <div className="sticky start-0 z-10 flex items-center justify-center bg-inherit px-1 tnum" data-testid="register-totals-count" title={t('gridx.totals_rows', { count })}>
        {fmt(count)}
      </div>
      {cols.map((c) => {
        const p = pin(c, true, cols);
        const code = c.id.startsWith('f:') ? c.id.slice(2) : null;
        const x = code ? data?.cols[code] : undefined;
        const tip = x ? t('gridx.totals_tip', { avg: x.avg === null ? '-' : fmt(x.avg), count: x.count }) : undefined;
        return (
          <div key={c.id} data-col={c.id} className={`min-w-0 truncate px-2 py-2 tnum ${p.className}`} style={p.style} data-testid={x ? `register-total-${code}` : undefined} title={tip}>
            {x && x.sum !== null ? fmt(x.sum) : ''}
          </div>
        );
      })}
    </div>
  );
}
