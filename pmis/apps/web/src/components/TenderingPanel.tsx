import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { TenderBidsPanel } from '@/components/TenderBidsPanel'; // DOM-25

interface Dashboard {
  qualifications: Array<Record<string, unknown>>;
  bidders: Array<Record<string, unknown>>;
  criteria: Array<Record<string, unknown>>;
  clarifications: Array<Record<string, unknown>>;
  awards: Array<Record<string, unknown>>;
  kpi: { bidders_per_tender: number | null; saving_vs_estimate: number; awards_to_unqualified: number };
}
interface Comparison {
  technical_closed: boolean;
  prices_sealed: boolean;
  bidders: Array<Record<string, unknown>>;
}

/** FEAT-12 tender page: Bidders, Clarifications, Technical, Commercial, Comparison, Award. */
export function TenderingPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'bidders' | 'clarifications' | 'technical' | 'commercial' | 'comparison' | 'award'>('bidders');
  const [tenderId, setTenderId] = useState('');
  const q = useQuery({
    queryKey: ['tendering'], retry: false,
    queryFn: () => api.get<Dashboard>('/tenders/dashboard'),
  });
  const compare = useQuery({
    queryKey: ['tenderCompare', tenderId], retry: false, enabled: tenderId.length >= 36,
    queryFn: () => api.get<Comparison>(`/tenders/${tenderId}/compare`),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['tendering'] });
    void qc.invalidateQueries({ queryKey: ['tenderCompare'] });
  };
  const closeTechnical = useMutation({
    mutationFn: () => api.post(`/tenders/${tenderId}/technical-close`,
      { body: { reason: 'Technical scores closed, price envelope opened' } }),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const rows = tab === 'bidders' ? d.bidders
    : tab === 'clarifications' ? d.clarifications
    : tab === 'technical' || tab === 'commercial'
      ? d.criteria.filter((c) => c.kind === tab)
      : tab === 'award' ? d.awards : [];
  return (
    <section className="card space-y-3 p-4" data-testid="feat12-tendering">
      <h3 className="font-semibold">{t('feat12.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat12.kpi_line', {
          per: d.kpi.bidders_per_tender ?? '—',
          saving: d.kpi.saving_vs_estimate,
          unqualified: d.kpi.awards_to_unqualified,
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {(['bidders', 'clarifications', 'technical', 'commercial', 'comparison', 'award'] as const).map((k) => (
          <button key={k} type="button" className="btn" data-testid={`feat12-tab-${k}`}
            onClick={() => setTab(k)}>{t(`feat12.tab_${k}`)}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" value={tenderId} onChange={(e) => setTenderId(e.target.value)}
          placeholder={t('feat12.tender_id')} data-testid="feat12-tender" />
        <button type="button" className="btn" onClick={() => closeTechnical.mutate()}>
          {t('feat12.close_technical')}
        </button>
        {compare.data && (
          <span className="text-sm" data-testid="feat12-sealed">
            {compare.data.prices_sealed ? t('feat12.prices_sealed') : t('feat12.prices_open')}
          </span>
        )}
      </div>
      {tab === 'comparison' && compare.data ? (
        <ul className="space-y-1 text-sm">
          {compare.data.bidders.map((b, i) => (
            <li key={String(b.bidder_id ?? i)}>
              {String(b.party_id)} · {t('feat12.weighted')} {String(b.weighted_score ?? '—')}
              {' · '}{t('feat12.price')} {b.price_total == null ? t('feat12.sealed') : String(b.price_total)}
              {b.below_minimum ? ` · ${t('feat12.below_minimum')}` : ''}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-1 text-sm">
          {rows.slice(0, 100).map((r, i) => (
            <li key={String(r.id ?? i)}>
              {Object.entries(r).filter(([, v]) => v != null).slice(0, 7)
                .map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-1">
        <p className="text-sm font-semibold">{t('feat12.qualifications')}</p>
        <ul className="space-y-1 text-sm">
          {d.qualifications.slice(0, 50).map((r, i) => (
            <li key={String(r.id ?? i)}>
              {String(r.category)} · {String(r.region ?? '')} · {t('feat12.limit')}{' '}
              {String(r.value_limit ?? '—')} · {t('feat12.valid_to')} {String(r.valid_to)}
            </li>
          ))}
        </ul>
      </div>
      <TenderBidsPanel />
    </section>
  );
}
