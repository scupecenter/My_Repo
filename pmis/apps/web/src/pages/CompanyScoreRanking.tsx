import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { FACTORS, useCompanyScoreRanking, type CompanyScore } from '@/api/companyScore';
import { useContractorPerformance } from '@/api/settings';
import { CompanyScoreBody } from '@/components/CompanyScoreCard';
import { bestFirst, scoreTone, typeSummary } from '@/lib/companyScoreGroups';
import { useRagThresholds } from '@/api/ragThresholds';
import { ragContext } from '@/lib/rag';
import { MonthRanking } from '@/components/ScoreHistory';
import { QueryFallback } from '@/components/States';

const VIEW_KEY = 'workspace.companyScoreView';

/**
 * Company score ranking (K5, K6): best first; a row or card opens the figures behind its score. Two views (table, cards, kept on this device) and a tab per
 * company type (CW contractor, TE vendor, supplier, ...) with the number of companies and their average; the rank is within the chosen tab.
 * A caller without the contractors view sees nothing.
 */
export function CompanyScoreRanking() {
  const { t } = useTranslation();
  const q = useCompanyScoreRanking();
  const perf = useContractorPerformance();
  const rankingCtx = ragContext(useRagThresholds().data?.items, 'contractor_ranking');
  const [open, setOpen] = useState<string | null>(null);
  const [type, setType] = useState('');
  const [view, setView] = useState<'table' | 'cards'>(() => (localStorage.getItem(VIEW_KEY) === 'cards' ? 'cards' : 'table'));
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  const typeOf = (id: string) => perf.data?.items.find((p) => p.party_id === id)?.type ?? 'other';
  const all = q.data?.items ?? [];
  const tabs = typeSummary(all, typeOf);
  const shown = bestFirst(type ? all.filter((s) => typeOf(s.party_id) === type) : all);
  const bound = q.data?.adjust_bound ?? 10;
  const pick = (v: 'table' | 'cards') => { localStorage.setItem(VIEW_KEY, v); setView(v); };
  const total = (s: CompanyScore) => (
    <>
      <span className={`chip ${scoreTone(s.total, rankingCtx)}`} data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : s.total}</span>
      {s.manual && <span className="chip ms-1 bg-card2" title={s.adjustment?.reason}>{t('companyScore.manual')}</span>}
    </>
  );
  return (
    <section className="card space-y-2 p-4" data-testid="cr-score">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('companyScore.ranking_title')}</h2>
        <span className="ms-auto inline-flex overflow-hidden rounded-md border border-line" role="group" aria-label={t('companyScore.view')}>
          {(['table', 'cards'] as const).map((v) => (
            <button key={v} type="button" className={`px-2 py-1 text-sm ${view === v ? 'bg-accentSoft text-accentText' : ''}`} aria-pressed={view === v} title={t(`companyScore.view_${v}_hint`)} data-testid={`rank-view-${v}`} onClick={() => pick(v)}>{t(`companyScore.view_${v}`)}</button>
          ))}
        </span>
      </div>
      <p className="text-sm text-mute">{t('companyScore.note')}</p>
      {!q.data && <QueryFallback queries={[q]} testid="cr-score-loading" />}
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
        <table className="w-full text-sm">
          <caption className="sr-only">{t('companyScore.ranking_title')}</caption>
          <thead className="text-mute"><tr><th className="p-2 text-start">#</th><th className="p-2 text-start">{t('companyScore.company')}</th><th className="p-2 text-start">{t('companyScore.total')}</th><th className="p-2" /></tr></thead>
          <tbody>
            {shown.map((s, i) => (
              <Fragment key={s.party_id}>
                <tr className="border-t border-line align-top" data-testid={`rank-${s.name}`}>
                  <td className="p-2">{i + 1}</td>
                  <td className="p-2 font-semibold">{s.name}</td>
                  <td className="p-2"><span className="chip bg-card2" data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : s.total}</span>{s.manual && <span className="chip ms-1 bg-card2">{t('companyScore.manual')}</span>}</td>
                  <td className="p-2"><button type="button" className="btn" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button></td>
                  <td className="p-2">{total(s)}</td>
                  <td className="p-2"><button className="btn" data-testid={`rank-open-${s.name}`} onClick={() => setOpen(open === s.party_id ? null : s.party_id)}>{t('companyScore.details')}</button></td>
                </tr>
                {open === s.party_id && <tr><td colSpan={4} className="p-2"><CompanyScoreBody s={s} bound={bound} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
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
