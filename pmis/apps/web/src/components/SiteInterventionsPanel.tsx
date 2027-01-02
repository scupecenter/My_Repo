import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { SiteInterventionsSettings } from '@/components/SiteInterventionsSettings';

interface Intervention { id: string; seq_no: number; discipline: string; scenario: string;
  status: string; planned_start: string | null; planned_finish: string | null }
interface SiteRow { id: string; site_code?: string; name?: string }

/** FEAT-02: independent intervention model per site; Settings cap per discipline. */
export function SiteInterventionsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [siteId, setSiteId] = useState('');
  const [discipline, setDiscipline] = useState('rf');
  const [scenario, setScenario] = useState('hot_swap');
  const [reason, setReason] = useState('');
  const sites = useQuery({ queryKey: ['feat02Sites'], retry: false,
    queryFn: () => api.get<{ items: SiteRow[] }>('/sites?limit=50') });
  const list = useQuery({ queryKey: ['feat02Interventions', siteId], retry: false, enabled: !!siteId,
    queryFn: () => api.get<{ items: Intervention[]; open_count: number }>(`/sites/${siteId}?view=interventions`) });
  const open = useMutation({
    mutationFn: () => api.patch(`/sites/${siteId}`, { body: { intervention: {
      action: 'open', reason, discipline, scenario,
      planned_start: new Date().toISOString().slice(0, 10),
      planned_finish: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
    } } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat02Interventions', siteId] }),
  });
  const transition = useMutation({
    mutationFn: (v: { id: string; status: string }) =>
      api.patch(`/sites/${siteId}`, { body: { intervention: { action: 'transition', id: v.id, reason: reason || 'Intervention update', status: v.status } } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat02Interventions', siteId] }),
  });
  return (
    <section className="card space-y-3 p-4" data-testid="feat02-interventions">
      <h3 className="font-semibold">{t('feat02.title')}</h3>
      <p className="text-sm text-mute">{t('feat02.help')}</p>
      <SiteInterventionsSettings />
      <div className="flex flex-wrap gap-2">
        <select aria-label={t('feat02.site')} value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">{t('feat02.site')}</option>
          {(sites.data?.items ?? []).map((s) => (
            <option key={s.id} value={s.id}>{s.site_code ?? s.id} {s.name ?? ''}</option>))}
        </select>
        <select aria-label={t('feat02.discipline')} value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
          {['civil', 'power', 'rf', 'transmission', 'core', 'it', 'other'].map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select aria-label={t('feat02.scenario')} value={scenario} onChange={(e) => setScenario(e.target.value)}>
          {['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation', 'upgrade'].map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <input aria-label={t('feat02.reason')} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={t('feat02.reason')} />
        <button type="button" className="btn" disabled={!siteId || reason.trim().length < 3 || open.isPending}
          onClick={() => open.mutate()}>{t('feat02.open')}</button>
      </div>
      {(open.isError || transition.isError) && (
        <p role="alert" className="text-sm">{errText(open.error ?? transition.error, t)}</p>)}
      <div className="grid grid-cols-6 gap-2 text-sm font-semibold" aria-label={t('feat02.title')}>
        <span>{t('feat02.seq')}</span><span>{t('feat02.discipline')}</span><span>{t('feat02.scenario')}</span>
        <span>{t('feat02.status')}</span><span>{t('feat02.planned')}</span><span>{t('feat02.actions')}</span></div>
      <ul className="text-sm">{(list.data?.items ?? []).map((i) => (
        <li key={i.id} className="grid grid-cols-6 gap-2 border-t border-line">
          <span>{i.seq_no}</span><span>{i.discipline}</span><span>{i.scenario}</span>
          <span>{i.status}</span><span>{i.planned_start ?? ''} – {i.planned_finish ?? ''}</span>
          <span>{i.status !== 'closed' && i.status !== 'cancelled' && (
            <button type="button" className="btn"
              onClick={() => transition.mutate({ id: i.id, status: 'closed' })}>{t('feat02.close')}</button>)}</span></li>))}
      </ul>
    </section>
  );
}
