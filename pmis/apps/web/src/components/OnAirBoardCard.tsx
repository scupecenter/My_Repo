import { useTranslation } from 'react-i18next';
import { useOnAirBoard } from '@/api/dashboard';
import { onAirBoardOn } from '@/lib/celebrate';
import { Tip } from '@/components/Tip';

/**
 * The On-Air board of the regions (N-115): which region took the most sites On-Air this month, and how many months in a row each region has taken at
 * least one. Read only, from GET /dashboard/on-air-board; the caller's regions apply on the server. Off with the Settings switch (Screens, Motion).
 */
export function OnAirBoardCard() {
  const { t, i18n } = useTranslation();
  const on = onAirBoardOn();
  const q = useOnAirBoard(on);
  if (!on || !q.data || !q.data.available || q.data.items.length === 0) return null;
  const ar = i18n.language.startsWith('ar');
  return (
    <section className="card p-4" data-testid="dash-onair-board" aria-label={t('onairboard.title')}>
      <h3 className="font-bold">{t('onairboard.title')}</h3>
      <p className="mb-2 text-xs text-mute">{t('onairboard.note', { month: q.data.month })}</p>
      <ol className="space-y-1.5">
        {q.data.items.map((r) => (
          <li key={r.region_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid={`onair-row-${r.code}`}>
            <span className={`chip tnum ${r.rank === 1 ? 'tone-ok' : ''}`} data-testid={`onair-rank-${r.code}`}>{r.rank}</span>
            <b className="min-w-24">{ar && r.name_ar ? r.name_ar : r.name_en}</b>
            <Tip text={t('onairboard.month_tip')}><span className="tnum" data-testid={`onair-month-${r.code}`}>{t('onairboard.month', { n: r.this_month })}</span></Tip>
            <span className="tnum text-mute">{t('onairboard.total', { n: r.on_air_total, sites: r.sites })}</span>
            <Tip text={t('onairboard.streak_tip', { best: r.best_streak_months })}>
              <span className="tnum" data-testid={`onair-streak-${r.code}`}>{r.streak_months > 0 ? t('onairboard.streak', { n: r.streak_months }) : t('onairboard.no_streak')}</span>
            </Tip>
          </li>
        ))}
      </ol>
    </section>
  );
}
