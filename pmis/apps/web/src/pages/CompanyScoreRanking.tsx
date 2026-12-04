import { ScoreReading } from '@/components/ScoreReading';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useCompanyScoreRanking } from '@/api/companyScore';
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
        <table className="w-full text-sm">
          <thead className="text-mute"><tr><th className="p-2 text-start">#</th><th className="p-2 text-start">{t('companyScore.company')}</th><th className="p-2 text-start">{t('companyScore.total')}</th><th className="p-2" /></tr></thead>
          <tbody>
            {q.data.items.map((s, i) => (
              <Fragment key={s.party_id}>
                <tr className="border-t border-line align-top" data-testid={`rank-${s.name}`}>
                  <td className="p-2">{i + 1}</td>
                  <td className="p-2 font-semibold">{s.name}</td>
                  <td className="p-2"><span className="chip bg-card2" data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : s.total}</span><ScoreReading score={s.total} compact testid={`score-reading-${s.name}`} className="ms-1" />{s.manual && <span className="chip ms-1 bg-card2">{t('companyScore.manual')}</span>}</td>
                  <td className="p-2"><button className="btn" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button></td>
                </tr>
                {open === s.party_id && <tr><td colSpan={4} className="p-2"><CompanyScoreBody s={s} bound={q.data.adjust_bound} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      <MonthRanking />
    </section>
  );
}
