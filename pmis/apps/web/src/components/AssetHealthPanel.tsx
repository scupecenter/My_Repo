import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  settings: { enabled?: boolean };
  health_map: Array<Record<string, unknown>>;
  plans: Array<Record<string, unknown> & { lines?: Array<Record<string, unknown>> }>;
  kpi: Record<string, number>;
}

/** FEAT-16: health map (criticality against health), renewal plan with
 *  budget slider, life-cycle cost. */
export function AssetHealthPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [budget, setBudget] = useState(100000);
  const q = useQuery({
    queryKey: ['assetHealth'], retry: false,
    queryFn: () => api.get<Dashboard>('/assets/health'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['assetHealth'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Asset health and renewal plan maintained' } });
  const run = useMutation({ mutationFn: () => post('/assets/health/run', {}), onSettled: invalidate });
  const saveCost = useMutation({
    mutationFn: () => post('/assets/health/replacement-costs', {
      asset_class: form.asset_class, year: Number(form.year), cost: Number(form.cost),
      currency: form.currency || 'LYD',
    }), onSettled: invalidate,
  });
  const build = useMutation({
    mutationFn: () => post('/assets/renewal-plans', {
      code: form.code || undefined, year_from: Number(form.year_from || new Date().getFullYear()),
      year_to: Number(form.year_to || new Date().getFullYear() + 4), budget_limit: budget,
    }), onSettled: invalidate,
  });
  const simulate = useMutation({
    mutationFn: (id: string) => post(`/assets/renewal-plans/${id}/simulate`, { budget_limit: budget }),
    onSettled: invalidate,
  });
  const approve = useMutation({
    mutationFn: (id: string) => post(`/assets/renewal-plans/${id}/approve`, {}),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat16-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="feat16-asset-health">
      <h3 className="font-semibold">{t('feat16.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat16.kpi_line', {
          poor: d.kpi.poor_health_pct, risk: d.kpi.risk_value,
          backlog: d.kpi.renewal_backlog, planned: d.kpi.planned_replacements,
          unplanned: d.kpi.unplanned_replacements,
        })}
      </p>
      <ul className="space-y-1 text-sm">
        {d.health_map.slice(0, 100).map((a, i) => (
          <li key={String(a.asset_id ?? i)}>
            {String(a.code)} · {String(a.criticality ?? '—')} · {t('feat16.score')} {String(a.score)}
            {' · '}{t('feat16.risk')} {String(a.risk_value)}
            {' · '}{t('feat16.life_cycle_cost')} {String(a.life_cycle_cost)}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={() => run.mutate()}>{t('feat16.run')}</button>
        {field('asset_class', t('feat16.asset_class'))}
        {field('year', t('feat16.year'))}
        {field('cost', t('feat16.cost'))}
        <button type="button" className="btn" onClick={() => saveCost.mutate()}>{t('feat16.save_cost')}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field('code', t('feat16.plan_code'))}
        {field('year_from', t('feat16.year_from'))}
        {field('year_to', t('feat16.year_to'))}
        <label className="text-sm">{t('feat16.budget')} {budget}
          <input type="range" min={0} max={1000000} step={5000} value={budget}
            data-testid="feat16-budget" onChange={(e) => setBudget(Number(e.target.value))} />
        </label>
        <button type="button" className="btn" onClick={() => build.mutate()}>{t('feat16.build')}</button>
      </div>
      <ul className="space-y-2 text-sm">
        {d.plans.map((p) => (
          <li key={String(p.id)}>
            {String(p.code)} · {String(p.status)} · {t('feat16.total_cost')} {String(p.total_cost)}
            {' · '}{t('feat16.risk')} {String(p.total_risk_before)} → {String(p.total_risk_after)}
            <button type="button" className="btn ms-2" onClick={() => simulate.mutate(String(p.id))}>
              {t('feat16.simulate')}
            </button>
            <button type="button" className="btn ms-2" onClick={() => approve.mutate(String(p.id))}>
              {t('feat16.approve')}
            </button>
            <ul className="ms-4">
              {(p.lines ?? []).map((l, i) => (
                <li key={String(l.id ?? i)}>
                  {String(l.asset_code ?? l.asset_class)} · {String(l.year)} · {String(l.action)}
                  {' · '}{String(l.cost)} · {String(l.status)}
                  {l.demand_id ? ` · ${t('feat16.demand')} ${String(l.demand_id)}` : ''}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
