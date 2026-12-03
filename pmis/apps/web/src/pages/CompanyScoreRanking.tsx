import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useCompanyScoreRanking } from '@/api/companyScore';
import { DataTable } from '@/components/DataTable';
import { CompanyScoreBody } from '@/components/CompanyScoreCard';
import { MonthRanking } from '@/components/ScoreHistory';

/** Company score ranking (K5): best first; a row opens the figures behind its score. A caller without the contractors view sees nothing. */
export function CompanyScoreRanking() {
  const { t } = useTranslation();
  const q = useCompanyScoreRanking();
  const [open, setOpen] = useState<string | null>(null);
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  return (
    <section className="card space-y-2 p-4" data-testid="cr-score">
      <h2 className="font-bold">{t('companyScore.ranking_title')}</h2>
      <p className="text-sm text-mute">{t('companyScore.note')}</p>
      {q.data && !q.data.items.length && <p className="text-sm">{t('companyScore.none')}</p>}
      {!!q.data?.items.length && (
        <DataTable
          headClass="text-mute"
          rows={q.data.items}
          rowKey={(s) => s.party_id}
          rowClass="border-t border-line align-top"
          rowTestId={(s) => `rank-${s.name}`}
          detail={(s) => open === s.party_id ? <tr><td colSpan={4} className="p-2"><CompanyScoreBody s={s} bound={q.data.adjust_bound} /></td></tr> : null}
          cols={[
            { id: 'n', head: '#', th: 'text-start', cell: (s) => q.data.items.indexOf(s) + 1 },
            { id: 'company', head: t('companyScore.company'), th: 'text-start', td: 'font-semibold', cell: (s) => s.name },
            { id: 'total', head: t('companyScore.total'), th: 'text-start', cell: (s) => <><span className="chip bg-card2" data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : s.total}</span>{s.manual && <span className="chip ms-1 bg-card2">{t('companyScore.manual')}</span>}</> },
            { id: 'open', head: null, cell: (s) => <button className="btn" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button> },
          ]}
          thClass="p-2"
        />
      )}
      <MonthRanking />
    </section>
  );
}
