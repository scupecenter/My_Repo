import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Run {
  id: string;
  scope_kind: string;
  stage: string;
  result: 'pass' | 'fail';
  pac_blocked: boolean;
  proposed_task: string | null;
  exceptions: Array<Record<string, unknown>>;
  approved_at: string | null;
}
interface Dashboard {
  definitions: Array<Record<string, unknown>>;
  targets: Array<Record<string, unknown>>;
  runs: Run[];
  open_snags: Array<Record<string, unknown>>;
  capacity_watch: Array<Record<string, unknown>>;
  kpi: { first_time_ssv_pass_rate: number | null; sites_below_target: number; open_snags: number };
}

/** FEAT-07: SSV sheet per sector, cluster target vs measured, trend, capacity watch. */
export function KpiAcceptancePanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'ssv' | 'cluster' | 'trend' | 'capacity'>('ssv');
  const [scopeRef, setScopeRef] = useState('');
  const [stage, setStage] = useState('ssv');
  const [importText, setImportText] = useState('');
  const q = useQuery({
    queryKey: ['kpiAcceptance'], retry: false,
    queryFn: () => api.get<Dashboard>('/network/kpis'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['kpiAcceptance'] });
  const importRows = useMutation({
    mutationFn: () => api.post('/network/kpis/import', {
      body: { text: importText, scope_kind: stage === 'cluster' ? 'cluster' : 'site',
        scope_ref: scopeRef, stage, reason: 'KPI measurement import' },
    }),
    onSettled: invalidate,
  });
  const evaluate = useMutation({
    mutationFn: () => api.post('/network/kpis/evaluate', {
      body: { scope_kind: stage === 'cluster' ? 'cluster' : 'site',
        scope_ref: scopeRef, stage, reason: 'KPI acceptance evaluation' },
    }),
    onSettled: invalidate,
  });
  const approve = useMutation({
    mutationFn: (id: string) => api.post(`/network/kpis/runs/${id}/approve`,
      { body: { reason: 'Quality approval of passing KPI run' } }),
    onSettled: invalidate,
  });
  const capacity = useMutation({
    mutationFn: () => api.post('/network/kpis/capacity-watch',
      { body: { reason: 'Capacity watch check' } }),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const runs = d.runs.filter((r) => tab === 'capacity' || r.stage === tab || tab === 'trend');
  return (
    <section className="card space-y-3 p-4" data-testid="feat07-kpi-acceptance">
      <h3 className="font-semibold">{t('feat07.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat07.kpi_line', {
          rate: d.kpi.first_time_ssv_pass_rate ?? '—',
          below: d.kpi.sites_below_target, snags: d.kpi.open_snags,
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {(['ssv', 'cluster', 'trend', 'capacity'] as const).map((k) => (
          <button key={k} type="button" className="btn" data-testid={`feat07-tab-${k}`}
            onClick={() => setTab(k)}>{t(`feat07.tab_${k}`)}</button>
        ))}
      </div>
      {tab === 'capacity' ? (
        <div className="space-y-2">
          <button type="button" className="btn" onClick={() => capacity.mutate()}>
            {t('feat07.capacity_check')}
          </button>
          <ul className="space-y-1 text-sm">
            {d.capacity_watch.map((r, i) => (
              <li key={String(r.id ?? i)}>
                {String(r.kpi_code)} · {t('feat07.weeks_above', { weeks: String(r.weeks_above) })}
                {' · '}{String(r.demand_ref ?? '')}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <ul className="space-y-1 text-sm">
            {runs.slice(0, 50).map((r) => (
              <li key={r.id} data-testid={`feat07-run-${r.result}`}>
                {r.stage} · {r.result === 'pass' ? t('feat07.pass') : t('feat07.fail')}
                {r.pac_blocked ? ` · ${t('feat07.pac_blocked')}` : ''}
                {r.proposed_task ? ` · ${t('feat07.proposed', { task: r.proposed_task })}` : ''}
                {r.exceptions.map((e, i) => (
                  <span key={i}> · {String(e.kpi_code)} {t('feat07.sector')} {String(e.sector_no ?? '—')}
                    : {String(e.measured ?? '—')}</span>
                ))}
                {r.result === 'pass' && !r.approved_at && (
                  <button type="button" className="btn ms-2" onClick={() => approve.mutate(r.id)}>
                    {t('feat07.approve')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <input className="input" value={scopeRef} onChange={(e) => setScopeRef(e.target.value)}
              placeholder={t('feat07.scope_ref')} data-testid="feat07-scope" />
            <select className="input" value={stage} onChange={(e) => setStage(e.target.value)}
              aria-label={t('feat07.stage')}>
              <option value="ssv">SSV</option>
              <option value="cluster">{t('feat07.tab_cluster')}</option>
              <option value="post_launch">{t('feat07.tab_trend')}</option>
            </select>
            <button type="button" className="btn" onClick={() => evaluate.mutate()}>
              {t('feat07.evaluate')}
            </button>
          </div>
          <div className="space-y-2">
            <label className="text-sm">{t('feat07.import_help')}</label>
            <textarea className="input w-full" rows={4} value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'throughput_dl\t1\t45\t20'} data-testid="feat07-import" />
            <button type="button" className="btn" onClick={() => importRows.mutate()}>
              {t('feat07.import')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
