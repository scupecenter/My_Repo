import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useCompanyScoreHistory, useCompanyScoreMonth, useFreezeCompanyScore } from '@/api/companyScore';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { PlainInput } from '@/components/fieldTypeLibrary';

const ARROW = { up: '▲', down: '▼', flat: '■', none: '' } as const;

/** K7: the frozen monthly scores of one company as a small line, the last month's change and the months as a list. Shows nothing until a month is frozen. */
export function ScoreTrend({ partyId }: { partyId: string }) {
  const { t } = useTranslation();
  const q = useCompanyScoreHistory(partyId);
  const rows = [...(q.data?.items ?? [])].reverse(); // oldest first for the line
  if (!rows.length) return q.data ? <p className="text-xs text-mute" data-testid="score-trend-empty">{t('companyScore.trend_none')}</p> : null;
  const pts = rows.filter((r) => r.total !== null);
  const w = 160, h = 36;
  const xy = (i: number, v: number) => `${pts.length < 2 ? w / 2 : (i * w) / (pts.length - 1)},${h - (v * h) / 100}`;
  const last = q.data!.items[0]!;
  return (
    <div className="space-y-1" data-testid="score-trend">
      <div className="flex items-center gap-3">
        <svg width={w} height={h} role="img" aria-label={t('companyScore.trend_title')} className="text-mute">
          <polyline fill="none" stroke="currentColor" strokeWidth="2" points={pts.map((r, i) => xy(i, r.total as number)).join(' ')} />
        </svg>
        <span className="chip bg-card2" data-testid="score-trend-last" data-direction={last.direction ?? 'none'}>
          {ARROW[last.direction ?? 'none']} {last.change === null || last.change === undefined ? '' : last.change > 0 ? `+${last.change}` : last.change}
        </span>
      </div>
      <ul className="flex flex-wrap gap-2 text-xs text-mute">
        {q.data!.items.map((r) => <li key={r.period} data-testid={`trend-${r.period}`}><bdi>{r.period}</bdi>: {r.total ?? t('companyScore.no_data')}{r.rank ? ` (#${r.rank}/${r.rank_of})` : ''}</li>)}
      </ul>
    </div>
  );
}

/** K7: the ranking as it was frozen for one month (YYYY-MM). */
export function MonthRanking() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState('');
  const ok = /^20\d\d-(0[1-9]|1[0-2])$/.test(period);
  const q = useCompanyScoreMonth(ok ? period : null);
  return (
    <div className="space-y-2" data-testid="score-month">
      <label className="block text-sm font-semibold">{t('companyScore.month_pick')}
        <PlainInput type="month" code="score-month-input" value={period} onChange={setPeriod} extra={{ className: 'input mt-1 font-normal', testid: 'score-month-input' }} /></label>
      {ok && q.data && !q.data.items.length && <p className="text-sm" data-testid="score-month-empty">{t('companyScore.month_none')}</p>}
      {!!q.data?.items.length && (
        <ol className="space-y-1 text-sm" data-testid="score-month-list">
          {q.data.items.map((r) => <li key={r.party_id}>#{r.rank ?? '–'} {r.name}: {r.total ?? t('companyScore.no_data')}</li>)}
        </ol>
      )}
    </div>
  );
}

/** K7: freeze a month by hand (the daily job does it once a month by itself). Reason required. */
export function FreezeMonth() {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useFreezeCompanyScore();
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState('');
  const ok = /^20\d\d-(0[1-9]|1[0-2])$/.test(period);
  return (
    <div className="space-y-2" data-testid="score-freeze">
      <button className="btn" data-testid="score-freeze-open" onClick={() => setOpen(true)}>{t('companyScore.freeze')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="score-freeze-dialog" title={t('companyScore.freeze')} busy={set.isPending} disabled={!ok}
          error={set.isError ? errText(set.error instanceof ApiError ? set.error : null, t) : null}
          onSubmit={(reason) => set.mutate({ period, reason }, { onSuccess: (r) => { toast(t('companyScore.frozen', { n: r.written })); setOpen(false); } })}>
          <p className="text-sm text-mute">{t('companyScore.freeze_note')}</p>
          <label className="block text-sm font-semibold">{t('companyScore.month_pick')}
            <PlainInput type="month" code="score-freeze-period" value={period} onChange={setPeriod} extra={{ className: 'input mt-1 font-normal', testid: 'score-freeze-period' }} /></label>
        </FormDialog>
      )}
    </div>
  );
}
