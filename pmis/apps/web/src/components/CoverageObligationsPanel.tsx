import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { CoverageObligationsSettings } from '@/components/CoverageObligationsSettings';
import { useSettingsRegistry } from '@/api/settingsRegistry';

interface Obligation { id: string; area_code: string; technology: string; target_pct: number;
  reached_pct: number | null; forecast_pct: number; gap_pct: number; due_date: string;
  met: boolean; at_risk: boolean }
interface Progress { enabled: boolean; is_estimate?: boolean; items: Obligation[];
  kpi: { population_covered_pct: number | null } }

/** FEAT-09: coverage obligations and regulator returns; optional from Settings. */
export function CoverageObligationsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [period, setPeriod] = useState('');
  // Optional module, off by default: the progress door is a POST, so it is
  // only called once Settings says the module is enabled; mounting this
  // panel on the Sites page writes nothing while it is off.
  const reg = useSettingsRegistry();
  const cfgItem = reg.data?.items.find((i) => i.key === 'regulatory.coverage');
  const cfg = (cfgItem?.current_value ?? cfgItem?.default ?? null) as { enabled?: boolean } | null;
  const moduleEnabled = cfg?.enabled === true;
  const progress = useQuery({ queryKey: ['feat09Progress'], retry: false, enabled: moduleEnabled,
    queryFn: () => api.post<Progress>('/coverage/progress', { body: {} }) });
  const generate = useMutation({
    mutationFn: () => api.post('/coverage/returns', { body: { reason, period_label: period } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat09Progress'] }),
  });
  const d = progress.data;
  return (
    <section className="card space-y-3 p-4" data-testid="feat09-coverage">
      <h3 className="font-semibold">{t('feat09.title')}</h3>
      <p className="text-sm text-mute">{t('feat09.help')}</p>
      <CoverageObligationsSettings />
      {!reg.isLoading && !moduleEnabled && <p className="text-sm">{t('feat09.disabled')}</p>}
      {d?.enabled && (<>
        <p className="text-sm">{t('feat09.covered')}: {d.kpi.population_covered_pct ?? '—'}%
          {d.is_estimate ? ` (${t('feat09.estimate')})` : ''}</p>
        <div className="grid grid-cols-8 gap-2 text-sm font-semibold" aria-label={t('feat09.title')}>
          <span>{t('feat09.area')}</span><span>{t('feat09.technology')}</span><span>{t('feat09.target')}</span>
          <span>{t('feat09.reached')}</span><span>{t('feat09.forecast')}</span><span>{t('feat09.gap')}</span>
          <span>{t('feat09.due')}</span><span>{t('feat09.state')}</span></div>
        <ul className="text-sm">{d.items.map((o) => (
          <li key={o.id} className="grid grid-cols-8 gap-2 border-t border-line">
            <span>{o.area_code}</span><span>{o.technology}</span><span>{o.target_pct}%</span>
            <span>{o.reached_pct ?? '—'}%</span><span>{o.forecast_pct}%</span><span>{o.gap_pct}%</span>
            <span>{o.due_date}</span>
            <span>{o.met ? t('feat09.met') : o.at_risk ? t('feat09.at_risk') : t('feat09.on_track')}</span></li>))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <input aria-label={t('feat09.period')} value={period} onChange={(e) => setPeriod(e.target.value)}
            placeholder={t('feat09.period')} />
          <input aria-label={t('feat09.reason')} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder={t('feat09.reason')} />
          <button type="button" className="btn"
            disabled={period.trim().length < 4 || reason.trim().length < 3 || generate.isPending}
            onClick={() => generate.mutate()}>{t('feat09.generate')}</button>
        </div>
        {generate.isError && <p role="alert" className="text-sm">{errText(generate.error, t)}</p>}
      </>)}
    </section>
  );
}
