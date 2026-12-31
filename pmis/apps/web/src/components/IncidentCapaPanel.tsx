import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

type Row = Record<string, unknown>;
interface Dash {
  enabled: boolean;
  investigations: Row[]; capa: Row[]; escalations: Row[];
  indicators: Row[]; stop_work: Row[];
}

/**
 * DOM-28 incident investigation and CAPA screen (Settings > Advanced
 * operations > HSE): investigations with owner and due date, CAPA actions
 * with overdue escalation, monthly HSE indicators computed from incidents,
 * PTW, toolbox talks and man-hours (manual override kept beside the
 * computed values), high-severity auto-open and PTW stop-work linked to
 * its task. While the incident area is off it shows where to activate it.
 */
export function IncidentCapaPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const q = useQuery({
    queryKey: ['hse-incident'], retry: false,
    queryFn: () => api.get<Dash>('/settings/hse-incident/dashboard'),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['hse-incident'] });
  };
  const action = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.post('/settings/hse-incident/action', { body: { ...body, reason } }),
    onSettled: invalidate,
  });
  const saveInvestigation = useMutation({
    mutationFn: () => api.post('/incident-investigations', {
      body: {
        incident_entity_id: form.incident_entity_id,
        method: form.method || 'five_whys',
        status: 'investigating',
        lead_id: form.owner_id || undefined,
        root_cause: form.root_cause || undefined,
        due_date: form.due_date || undefined,
        reason,
      },
    }),
    onSettled: invalidate,
  });
  const saveCapa = useMutation({
    mutationFn: () => api.post('/incident-investigations/capa', {
      body: {
        investigation_id: form.investigation_id,
        kind: form.capa_kind || 'corrective',
        action_en: form.action_en,
        owner_id: form.owner_id || undefined,
        due_date: form.due_date || undefined,
        status: 'open',
        reason,
      },
    }),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const field = (key: string, type = 'text') => (
    <label key={key} className="block text-sm">
      {t(`dom28.${key}`)}
      <input type={type} className="input mt-1 w-full" data-testid={`dom28-f-${key}`}
        value={form[key] ?? ''} onChange={(e) => set(key, e.target.value)} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="dom28-incident-capa">
      <h3 className="font-semibold">{t('dom28.title')}</h3>
      {!d.enabled && <p className="text-sm text-mute">{t('dom28.disabled')}</p>}
      {d.enabled && (
        <>
          <ul className="space-y-1 text-sm" data-testid="dom28-investigations">
            {d.investigations.map((r) => (
              <li key={String(r.id)}>
                {String(r.method)} · {String(r.status)} · {t('dom28.owner')}{' '}
                {String(r.lead_id ?? '—')} · {t('dom28.due')} {String(r.due_date ?? '—')}
              </li>
            ))}
          </ul>
          <ul className="space-y-1 text-sm" data-testid="dom28-capa">
            {d.capa.map((r) => (
              <li key={String(r.id)}>
                {String(r.kind)}: {String(r.action_en)} · {String(r.status)} ·{' '}
                {t('dom28.due')} {String(r.due_date ?? '—')}
              </li>
            ))}
          </ul>
          <p className="text-sm" data-testid="dom28-escalations">
            {t('dom28.escalations', { count: d.escalations.length })}
          </p>
          <ul className="space-y-1 text-sm" data-testid="dom28-indicators">
            {d.indicators.map((r) => (
              <li key={String(r.id)}>
                {t('dom28.indicator_line', {
                  period: String(r.period), ltifr: String(r.ltifr ?? '—'),
                  trifr: String(r.trifr ?? '—'), hours: String(r.man_hours),
                  source: String(r.man_hours_source),
                })}
              </li>
            ))}
          </ul>
          <ul className="space-y-1 text-sm" data-testid="dom28-stop-work">
            {d.stop_work.map((r) => (
              <li key={String(r.id)}>
                {String(r.ptw_ref)} · {t('dom28.task')} {String(r.task_id ?? '—')} ·{' '}
                {String(r.status)}
              </li>
            ))}
          </ul>
          <div className="grid gap-3 sm:grid-cols-3">
            {field('incident_entity_id')}{field('investigation_id')}
            {field('owner_id')}{field('severity')}{field('method')}
            {field('root_cause')}{field('capa_kind')}{field('action_en')}
            {field('due_date', 'date')}{field('period')}
            {field('man_hours', 'number')}{field('man_hours_source')}
            {field('ptw_count', 'number')}{field('toolbox_talks', 'number')}
            {field('ptw_ref')}{field('task_id')}
          </div>
          <label className="block text-sm">
            {t('dom28.reason')}
            <input className="input mt-1 w-full" data-testid="dom28-reason"
              value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="dom28-auto-open"
              disabled={reason.trim().length < 3 || action.isPending}
              onClick={() => action.mutate({
                action: 'auto_open', incident_entity_id: form.incident_entity_id,
                severity: form.severity, owner_id: form.owner_id,
              })}>{t('dom28.auto_open')}</button>
            <button type="button" className="btn" data-testid="dom28-save-investigation"
              disabled={reason.trim().length < 3 || saveInvestigation.isPending}
              onClick={() => saveInvestigation.mutate()}>
              {t('dom28.save_investigation')}</button>
            <button type="button" className="btn" data-testid="dom28-save-capa"
              disabled={reason.trim().length < 3 || saveCapa.isPending}
              onClick={() => saveCapa.mutate()}>{t('dom28.save_capa')}</button>
            <button type="button" className="btn" data-testid="dom28-capa-tick"
              disabled={action.isPending}
              onClick={() => action.mutate({ action: 'capa_tick' })}>
              {t('dom28.capa_tick')}</button>
            <button type="button" className="btn" data-testid="dom28-compute"
              disabled={reason.trim().length < 3 || action.isPending}
              onClick={() => action.mutate({
                action: 'compute_indicators', period: form.period,
                man_hours: form.man_hours ? Number(form.man_hours) : undefined,
                man_hours_source: form.man_hours_source || 'manual',
                ptw_count: form.ptw_count ? Number(form.ptw_count) : undefined,
                toolbox_talks: form.toolbox_talks
                  ? Number(form.toolbox_talks) : undefined,
              })}>{t('dom28.compute')}</button>
            <button type="button" className="btn" data-testid="dom28-stop"
              disabled={reason.trim().length < 3 || action.isPending}
              onClick={() => action.mutate({
                action: 'stop_work', ptw_ref: form.ptw_ref, task_id: form.task_id,
              })}>{t('dom28.stop')}</button>
          </div>
        </>
      )}
    </section>
  );
}
