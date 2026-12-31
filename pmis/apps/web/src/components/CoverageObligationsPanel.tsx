import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';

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
  const progress = useQuery({ queryKey: ['feat09Progress'], retry: false,
    queryFn: () => api.get<Progress>('/coverage/progress') });
  const generate = useMutation({
    mutationFn: () => api.post('/regulatory/returns/generate', { reason, period_label: period }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat09Progress'] }),
  });
  const d = progress.data;
  return (
    <section className="card space-y-3 p-4" data-testid="feat09-coverage">
      <h3 className="font-semibold">{t('feat09.title')}</h3>
      <p className="text-sm text-mute">{t('feat09.help')}</p>
      {d && !d.enabled && <p className="text-sm">{t('feat09.disabled')}</p>}
      {d?.enabled && (<>
        <p className="text-sm">{t('feat09.covered')}: {d.kpi.population_covered_pct ?? '—'}%
          {d.is_estimate ? ` (${t('feat09.estimate')})` : ''}</p>
        <table className="w-full text-sm"><thead><tr>
          <th>{t('feat09.area')}</th><th>{t('feat09.technology')}</th><th>{t('feat09.target')}</th>
          <th>{t('feat09.reached')}</th><th>{t('feat09.forecast')}</th><th>{t('feat09.gap')}</th>
          <th>{t('feat09.due')}</th><th>{t('feat09.state')}</th>
        </tr></thead><tbody>
          {d.items.map((o) => (
            <tr key={o.id}><td>{o.area_code}</td><td>{o.technology}</td><td>{o.target_pct}%</td>
              <td>{o.reached_pct ?? '—'}%</td><td>{o.forecast_pct}%</td><td>{o.gap_pct}%</td>
              <td>{o.due_date}</td>
              <td>{o.met ? t('feat09.met') : o.at_risk ? t('feat09.at_risk') : t('feat09.on_track')}</td></tr>))}
        </tbody></table>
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
