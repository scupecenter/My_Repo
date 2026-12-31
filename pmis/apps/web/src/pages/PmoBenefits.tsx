import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRegisterRecords } from '@/api/registers';
import type { RegisterRecord } from '@/api/types';
import { QueryFallback } from '@/components/States';
import { PmoBusinessCasePanel } from './PmoBusinessCasePanel';
import type { Row } from '@/api/row';

type BenefitPortfolioGroup = {
  portfolioCode: string;
  count: number;
  target: number;
  realized: number;
  atRisk: number;
  dueReviews: number;
  records: RegisterRecord[];
};

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Portfolio view of the one benefits register: group by the benefit's portfolio_code
 * (blank = unassigned), sum target/realized, count at-risk benefits and reviews due
 * on or before `today`. Pure so the aggregation is unit-tested without a server.
 */
export function groupBenefitsByPortfolio(
  records: RegisterRecord[], today: string,
): BenefitPortfolioGroup[] {
  const groups = new Map<string, BenefitPortfolioGroup>();
  for (const r of records) {
    const d = (r.data ?? {}) as Row;
    const code = str(d.portfolio_code).trim();
    const g = groups.get(code) ?? {
      portfolioCode: code, count: 0, target: 0, realized: 0, atRisk: 0, dueReviews: 0, records: [],
    };
    g.count += 1;
    g.target += num(d.target_value);
    g.realized += num(d.realized_value);
    if (str(d.status) === 'AtRisk') g.atRisk += 1;
    const next = str(d.next_review_date);
    if (next && next <= today) g.dueReviews += 1;
    g.records.push(r);
    groups.set(code, g);
  }
  return [...groups.values()].sort((a, b) => a.portfolioCode.localeCompare(b.portfolioCode));
}

/**
 * PMO benefits portfolio page (/pmo/benefits): the portfolio reading of the existing
 * benefits_realization register (migration 9628) — per-portfolio totals, at-risk and
 * due-review counts, and each benefit linked to its register record. No new endpoint,
 * store or permission: the generic register door serves the one register, so grants,
 * RLS and approval states stay exactly as the register defines them.
 */
export function PmoBenefits() {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const q = useRegisterRecords('benefits_realization',
    { q: '', region_id: '', state: '', record_type: '' });
  const records = useMemo(
    () => (q.data?.pages ?? []).flatMap((p) => p.items), [q.data]);
  const today = new Date().toISOString().slice(0, 10);
  const groups = useMemo(() => groupBenefitsByPortfolio(records, today)
    .filter((g) => !filter || g.portfolioCode.toLowerCase().includes(filter.toLowerCase())),
  [records, today, filter]);

  return (
    <section className="card space-y-4 p-4" data-testid="pmo-benefits-page">
      {/* DOM-19: reviews are recorded in the benefit_reviews register
          (the retired POST /pmo/benefit-reviews form is gone); New review
          opens it with the benefit filled through the link prefill. */}
      <div data-testid="benefit-review-create">
        <Link className="btn btn-accent" data-testid="benefit-review-new"
          to="/registers/benefit_reviews?record=new">{t('pmoTail.new_review')}</Link>
      </div>
      <div>
        <h1 className="font-bold">{t('pmoBenefits.title')}</h1>
        <p className="text-sm text-mute">{t('pmoBenefits.note')}</p>
        <Link className="btn px-2 py-1 text-xs" to="/pmo/benefits/complete" data-testid="pmo-benefits-complete-link">PMO portfolio / benefits / finance / governance</Link>
      </div>
      <label className="block max-w-sm text-sm">
        {t('pmoBenefits.filter')}
        <input className="input mt-1 w-full" data-testid="pmo-benefits-filter" value={filter}
          onChange={(e) => setFilter(e.target.value)} />
      </label>
      {!q.data && <QueryFallback queries={[q]} testid="pmo-benefits-loading" />}
      {q.data && groups.length === 0 && (
        <p className="text-sm text-mute" data-testid="pmo-benefits-empty">{t('pmoBenefits.empty')}</p>
      )}
      {groups.map((g) => (
        <div key={g.portfolioCode || 'unassigned'} className="border-t border-line pt-3"
          data-testid={`pmo-benefits-portfolio-${g.portfolioCode || 'unassigned'}`}>
          <h2 className="text-sm font-semibold">
            {g.portfolioCode || t('pmoBenefits.unassigned')}
            <span className="font-normal text-mute">
              {' · '}{t('pmoBenefits.summary', {
                count: g.count, target: g.target, realized: g.realized,
                atRisk: g.atRisk, due: g.dueReviews,
              })}
            </span>
          </h2>
          <ul className="mt-1 space-y-1">
            {g.records.map((r) => {
              const d = (r.data ?? {}) as Row;
              return (
                <li key={r.id} className="text-sm" data-testid={`pmo-benefits-record-${r.id}`}>
                  <Link className="font-semibold underline"
                    to={`/registers/benefits_realization/records/${r.id}`}>
                    {str(d.benefit_code) || r.id}
                  </Link>
                  <span className="text-mute">
                    {' '}{str(d.title)}
                    {str(d.status) && <> · {str(d.status)}</>}
                    {str(d.next_review_date) && (
                      <> · {t('pmoBenefits.next_review', { date: str(d.next_review_date) })}</>
                    )}
                    {' '}<Link className="underline" data-testid={`pmo-benefits-new-review-${r.id}`}
                      to={`/registers/benefit_reviews?record=new&link_field=benefit_id&link_to=${r.id}${(r as unknown as Row).site_id ? `&link_site=${String((r as unknown as Row).site_id)}` : ''}`}>
                      {t('pmoTail.new_review')}</Link>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <PmoBusinessCasePanel />
      {q.hasNextPage && (
        <button type="button" className="btn" data-testid="pmo-benefits-more"
          disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('pmoBenefits.more')}
        </button>
      )}
    </section>
  );
}
