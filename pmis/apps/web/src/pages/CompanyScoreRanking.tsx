import { ResponsiveTable } from '@/components/ResponsiveTable';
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

      {!!all.length && (
        <div className="flex flex-wrap gap-2 text-sm" role="tablist" aria-label={t('companyScore.by_type')} data-testid="rank-types">
          <button type="button" role="tab" aria-selected={type === ''} className={`chip border border-line ${type === '' ? 'ring-2 ring-accent' : ''}`} title={t('companyScore.type_all_hint')} data-testid="rank-type-all" onClick={() => setType('')}>
            {t('companyScore.type_all')} <b className="ms-1 tnum">{all.length}</b>
          </button>
          {tabs.map((x) => (
            <button key={x.type} type="button" role="tab" aria-selected={type === x.type} className={`chip border border-line ${type === x.type ? 'ring-2 ring-accent' : ''}`} title={t('companyScore.type_hint', { avg: x.avg ?? '-' })} data-testid={`rank-type-${x.type}`} onClick={() => setType(x.type)}>
              {t(`dash.delay.type.${x.type}`, { defaultValue: x.type })} <b className="ms-1 tnum">{x.count}</b>
              <span className="ms-1 text-xs text-mute">{t('companyScore.avg')} {x.avg ?? '-'}</span>
            </button>
          ))}
        </div>
      )}
      {q.data && !shown.length && <p className="text-sm">{t('companyScore.none')}</p>}
      {!!shown.length && view === 'table' && (
        <ResponsiveTable className="w-full text-sm">
          <thead className="text-mute"><tr><th className="p-2 text-start">#</th><th className="p-2 text-start">{t('companyScore.company')}</th><th className="p-2 text-start">{t('companyScore.total')}</th><th className="p-2" /></tr></thead>
          <tbody>
            {q.data.items.map((s, i) => (
              <Fragment key={s.party_id}>
                <tr className="border-t border-line align-top" data-testid={`rank-${s.name}`}>
                  <td className="p-2">{i + 1}</td>
                  <td className="p-2 font-semibold">{s.name}</td>
                  <td className="p-2"><span className="chip bg-card2" data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : s.total}</span>{s.manual && <span className="chip ms-1 bg-card2">{t('companyScore.manual')}</span>}</td>
                  <td className="p-2"><button className="btn" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button></td>
                </tr>
                {open === s.party_id && <tr><td colSpan={4} className="p-2"><CompanyScoreBody s={s} bound={q.data.adjust_bound} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </ResponsiveTable>
      )}
      {!!shown.length && view === 'cards' && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="rank-cards">
          {shown.map((s, i) => (
            <article key={s.party_id} className="rounded-lg border border-line p-3" data-testid={`rank-card-${s.name}`}>
              <div className="flex items-center gap-2">
                <span className="chip bg-card2 tnum" title={t('companyScore.rank_hint')}>#{i + 1}</span>
                <b className="min-w-0 flex-1 truncate" title={s.name}>{s.name}</b>
                {total(s)}
              </div>
              <p className="mt-1 text-xs text-mute">{t(`dash.delay.type.${typeOf(s.party_id)}`, { defaultValue: typeOf(s.party_id) })}</p>
              <ul className="mt-2 space-y-1">
                {FACTORS.map((f) => {
                  const l = s.factors.find((x) => x.factor === f);
                  const v = l?.value ?? null;
                  return (
                    <li key={f} className="flex items-center gap-2 text-xs" title={`${t(`companyScore.f_${f}`)}: ${v ?? t('companyScore.no_data')}`}>
                      <span className="w-28 truncate">{t(`companyScore.f_${f}`)}</span>
                      <span className="h-1.5 flex-1 rounded bg-card2"><span className={`block h-1.5 rounded ${v !== null && v < 75 ? 'bg-late' : 'bg-accent'}`} style={{ width: `${v ?? 0}%` }} /></span>
                      <span className="w-8 text-end tnum">{v ?? '-'}</span>
                    </li>
                  );
                })}
              </ul>
              <button className="btn mt-2" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button>
              {open === s.party_id && <div className="mt-2"><CompanyScoreBody s={s} bound={bound} /></div>}
            </article>
          ))}
        </div>
      )}
      <MonthRanking />
    </section>
  );
}
