import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useCompanyScoreRanking } from '@/api/companyScore';
import { CompanyScoreBody } from '@/components/CompanyScoreCard';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { MonthRanking } from '@/components/ScoreHistory';

type Score = NonNullable<ReturnType<typeof useCompanyScoreRanking>['data']>['items'][number];

/** Company score ranking (K5): best first; a row opens the figures behind its score. A caller without the contractors view sees nothing. */
export function CompanyScoreRanking() {
  const { t } = useTranslation();
  const q = useCompanyScoreRanking();
  const [open, setOpen] = useState<string | null>(null);
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  const cols: StdCol<Score>[] = [
    { id: 'rank', label: '#', w: 60, cell: (s) => String((q.data?.items.indexOf(s) ?? 0) + 1), text: (s) => String((q.data?.items.indexOf(s) ?? 0) + 1) },
    { id: 'company', label: t('companyScore.company'), w: 240, pinned: true, cell: (s) => <span className="font-semibold">{s.name}</span>, text: (s) => s.name },
    { id: 'total', label: t('companyScore.total'), w: 200, cell: (s) => <><span className="chip bg-card2" data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : s.total}</span>{s.manual && <span className="chip ms-1 bg-card2">{t('companyScore.manual')}</span>}</>, text: (s) => (s.total === null ? '' : String(s.total)) },
    { id: 'open', label: '', w: 120, action: true, cell: (s) => <button className="btn" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button>, text: () => '' },
  ];
  return (
    <section className="card space-y-2 p-4" data-testid="cr-score">
      <h2 className="font-bold">{t('companyScore.ranking_title')}</h2>
      <p className="text-sm text-mute">{t('companyScore.note')}</p>
      {q.data && !q.data.items.length && <p className="text-sm">{t('companyScore.none')}</p>}
      {!!q.data?.items.length && (
        <StandardTable<Score> screen="company-score-ranking" testid="cr-score-table" cols={cols} rows={q.data.items} rowId={(s) => s.party_id} rowTestId={(s) => `rank-${s.name}`} exportName="company-score-ranking" noun="items"
          rowExpand={(s) => open === s.party_id ? <div role="row" className="border-b border-line p-2"><CompanyScoreBody s={s} bound={q.data.adjust_bound} /></div> : null} />
      )}
      <MonthRanking />
    </section>
  );
}
