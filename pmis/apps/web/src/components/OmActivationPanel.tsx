import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  landing_steps: Array<Record<string, unknown>>;
  om_pack_items: Array<Record<string, unknown>>;
  flows: Array<Record<string, unknown>>;
  readiness: Record<string, unknown>;
  kpi: Record<string, unknown>;
}

/** FEAT-29: O&M ordered landing set and one-click activation pack. */
export function OmActivationPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['feat29'], retry: false,
    queryFn: () => api.get<Dashboard>('/om-activation/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['feat29'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'O&M activation maintained' } });
  const flow = useMutation({
    mutationFn: () => post('/om-activation/alarm-flow', {
      alarm_ref: form.alarm_ref || undefined, site_ref: form.site_ref || '',
      cost_amount: Number(form.cost_amount || 0),
    }), onSettled: invalidate,
  });
  const advance = useMutation({
    mutationFn: (pr: number) => post('/om-activation/landing', {
      pr_number: pr, state: 'landed',
    }), onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat29-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat29-om-activation">
      <h2 className="font-bold">{t('feat29.title')}</h2>
      <p className="text-sm text-mute">{t('feat29.kpi_line', {
        total: String(d.kpi.steps_total ?? 0), landed: String(d.kpi.steps_landed ?? 0),
        retired: String(d.kpi.steps_retired ?? 0),
        flows: String(d.kpi.flows_costed ?? 0),
        pack: String(d.readiness.om_pack_filled ?? 0),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('alarm_ref', t('feat29.alarm_ref'))}
        {field('site_ref', t('feat29.site_ref'))}
        {field('cost_amount', t('feat29.cost_amount'))}
      </div>
      <button type="button" className="btn" data-testid="feat29-flow"
        onClick={() => flow.mutate()}>{t('feat29.run_flow')}</button>
      <h3 className="font-semibold">{t('feat29.landing')}</h3>
      <ol className="space-y-1 text-sm">
        {d.landing_steps.map((s) => (
          <li key={String(s.step_order)}>
            {String(s.step_order)}. #{String(s.pr_number)} · {String(s.title_en)}
            {' · '}{String(s.state)}
            {s.state === 'pending' && (
              <button type="button" className="btn ms-2" data-testid="feat29-land"
                onClick={() => advance.mutate(Number(s.pr_number))}>
                {t('feat29.mark_landed')}</button>
            )}
          </li>
        ))}
      </ol>
      <h3 className="font-semibold">{t('feat29.pack')}</h3>
      <ul className="space-y-1 text-sm">
        {d.om_pack_items.map((i) => (
          <li key={String(i.setting_key)}>{String(i.sort_order)}. {String(i.setting_key)}</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat29.flows')}</h3>
      <ul className="space-y-1 text-sm">
        {d.flows.map((f) => (
          <li key={String(f.id)}>{String(f.alarm_ref)} · {String(f.site_ref)}
            {' · '}{String(f.state)}</li>
        ))}
      </ul>
    </section>
  );
}
