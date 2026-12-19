import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useCompanyScoreRanking } from '@/api/companyScore';
import { CompanyScoreBody } from '@/components/CompanyScoreCard';
import { MonthRanking } from '@/components/ScoreHistory';
import { StandardTable, type StdCol } from '@/components/StandardTable';

/** Company score ranking (K5): best first; a row opens the figures behind its score. A caller without the contractors view sees nothing. */
export function CompanyScoreRanking() {
  const { t } = useTranslation();
  const q = useCompanyScoreRanking();
  const [open, setOpen] = useState<string | null>(null);
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  type S = NonNullable<typeof q.data>['items'][number];
  const cols: StdCol<S>[] = [
    { id: 'rank', label: '#', w: 50, text: (s) => String((q.data?.items ?? []).indexOf(s) + 1), cell: (s) => (q.data?.items ?? []).indexOf(s) + 1 },
    { id: 'company', label: t('companyScore.company'), w: 240, pinned: true, text: (s) => s.name, cell: (s) => <span className="font-semibold" dir="auto">{s.name}</span> },
    { id: 'total', label: t('companyScore.total'), w: 130, text: (s) => (s.total === null ? t('companyScore.no_data') : String(s.total)), cell: (s) => <><span className="chip bg-card2" data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : s.total}</span>{s.manual && <span className="chip ms-1 bg-card2">{t('companyScore.manual')}</span>}</> },
    { id: 'act', label: '', w: 100, action: true, text: () => '', cell: (s) => <button className="btn" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button> },
  ];
  return (
    <section className="card space-y-2 p-4" data-testid="cr-score">
      <h2 className="font-bold">{t('companyScore.ranking_title')}</h2>
      <p className="text-sm text-mute">{t('companyScore.note')}</p>
      <StandardTable<S> screen="company-score-ranking" export={false} testid="rank" cols={cols} rows={q.data?.items ?? []} rowId={(s) => s.party_id} rowTestId={(s) => `rank-${s.name}`}
        empty={t('companyScore.none')} exportName="company-score-ranking" noun="items"
        rowExpand={(s) => (open === s.party_id ? <div className="border-b border-line p-2"><CompanyScoreBody s={s} bound={q.data!.adjust_bound} /></div> : null)} />
      <MonthRanking />
    </section>
  );
}
