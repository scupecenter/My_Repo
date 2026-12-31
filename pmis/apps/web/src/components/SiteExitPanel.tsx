import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  exits: Array<Record<string, unknown>>;
  alerts: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-30: Exit tab content — open items and money still running. */
export function SiteExitPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['feat30'], retry: false,
    queryFn: () => api.get<Dashboard>('/sites/exit/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['feat30'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Site exit maintained' } });
  const create = useMutation({
    mutationFn: () => post(`/sites/${form.site_id || 'exit'}/exit`, {
      site_id: form.site_id || undefined, site_ref: form.site_ref || '',
      ownership_type: form.ownership_type || 'leased', rfd_approved: true,
      reason: form.exit_reason || 'Dismantling approved',
      monthly_costs: { lease: Number(form.lease_cost || 0) },
    }), onSettled: invalidate,
  });
  const closeItem = useMutation({
    mutationFn: (id: string) => post(`/sites/exit/items/${id}/close`, {
      evidence: form.evidence || '', linked_record: form.linked_record || undefined,
    }), onSettled: invalidate,
  });
  const closeExit = useMutation({
    mutationFn: (id: string) => post(`/sites/exit/${id}/close`, {}),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat30-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat30-site-exit">
      <h2 className="font-bold">{t('feat30.title')}</h2>
      <p className="text-sm text-mute">{t('feat30.kpi_line', {
        open: String(d.kpi.open_exits ?? 0), closed: String(d.kpi.closed_exits ?? 0),
        running: String(d.kpi.money_still_running ?? 0),
        after: String(d.kpi.cost_paid_after_exit ?? 0),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('site_ref', t('feat30.site_ref'))}
        {field('site_id', t('feat30.site_id'))}
        {field('ownership_type', t('feat30.ownership_type'))}
        {field('lease_cost', t('feat30.lease_cost'))}
        {field('evidence', t('feat30.evidence'))}
        {field('linked_record', t('feat30.linked_record'))}
      </div>
      <button type="button" className="btn" data-testid="feat30-create"
        onClick={() => create.mutate()}>{t('feat30.create')}</button>
      {d.alerts.length > 0 && (
        <p className="text-sm" data-testid="feat30-alerts">
          {t('feat30.cost_alert')}: {d.alerts.length}</p>
      )}
      <ul className="space-y-3 text-sm">
        {d.exits.map((e) => (
          <li key={String(e.id)}>
            <strong>{String(e.site_ref)}</strong> · {String(e.ownership_type)}
            {' · '}{String(e.status)} · {t('feat30.open_required')}: {String(e.open_required)}
            {' · '}{t('feat30.money_running')}: {String(e.money_still_running)}
            <ul className="ms-4 space-y-1">
              {(e.items as Array<Record<string, unknown>> ?? []).map((i) => (
                <li key={String(i.id)}>
                  {String(i.kind)} · {String(i.state)}
                  {i.state === 'open' && (
                    <button type="button" className="btn ms-2" data-testid="feat30-close-item"
                      onClick={() => closeItem.mutate(String(i.id))}>
                      {t('feat30.close_item')}</button>
                  )}
                </li>
              ))}
            </ul>
            {e.status !== 'closed' && (
              <button type="button" className="btn" data-testid="feat30-close-exit"
                onClick={() => closeExit.mutate(String(e.id))}>
                {t('feat30.close_exit')}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
