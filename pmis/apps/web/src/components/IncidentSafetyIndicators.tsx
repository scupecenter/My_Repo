import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gauge } from 'lucide-react';
import { useAdvancedOps, useIncidentIndicators } from '@/api/advancedOps';

/**
 * GAP2-09 (migration 9120): safety indicators of the incidents register: counts by severity, open
 * and overdue investigations and CAPA, verified CAPA, average days to close and repeat root-cause
 * categories. Shown on the incidents register page while the
 * `advanced_ops.incident_investigation` area switch is on (off by default).
 */
export function IncidentSafetyIndicators() {
  const { t } = useTranslation();
  const ops = useAdvancedOps();
  const enabled = !!ops.data?.config.incident_investigation?.enabled;
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useIncidentIndicators(from, to, enabled);
  if (!enabled) return null;
  const d = q.data;
  const cell = (label: string, value: number | string, testid: string) => (
    <div className="rounded-md bg-card p-2 text-center" data-testid={testid}>
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-xs text-mute">{label}</div>
    </div>
  );
  return (
    <section className="mb-3 rounded-md bg-card2 p-3 text-sm" data-testid="incident-indicators" aria-label={t('incidentInv.indicators_title')}>
      <div className="mb-2 flex flex-wrap items-center gap-2 font-semibold">
        <Gauge size={14} />{t('incidentInv.indicators_title')}
        <span className="ms-auto flex items-center gap-2 font-normal">
          <input type="date" className="input" data-testid="incident-indicators-from" aria-label={t('incidentInv.from')} value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" className="input" data-testid="incident-indicators-to" aria-label={t('incidentInv.to')} value={to} onChange={(e) => setTo(e.target.value)} />
        </span>
      </div>
      {q.isLoading && <p className="text-mute">{t('loading')}</p>}
      {q.isError && <p className="text-lateInk" data-testid="incident-indicators-error">{t('incidentInv.error_load')}</p>}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {cell(t('incidentInv.incidents_total'), d.incidents, 'ind-incidents')}
            {cell(t('incidentInv.inv_open'), d.investigations_open, 'ind-inv-open')}
            {cell(t('incidentInv.inv_overdue'), d.investigations_overdue, 'ind-inv-overdue')}
            {cell(t('incidentInv.inv_closed'), d.investigations_closed, 'ind-inv-closed')}
            {cell(t('incidentInv.capa_open'), d.capa_open, 'ind-capa-open')}
            {cell(t('incidentInv.capa_overdue'), d.capa_overdue, 'ind-capa-overdue')}
            {cell(t('incidentInv.capa_verified'), d.capa_verified, 'ind-capa-verified')}
            {cell(t('incidentInv.avg_days'), d.avg_days_to_close ?? '—', 'ind-avg-days')}
          </div>
          {Object.keys(d.by_severity).length > 0 && (
            <p className="mt-2 text-mute" data-testid="ind-by-severity">
              {t('incidentInv.by_severity')}: {Object.entries(d.by_severity).map(([sev, n]) => `${sev}: ${n}`).join(' · ')}
            </p>
          )}
          {d.repeat_root_causes.length > 0 && (
            <p className="mt-1 text-mute" data-testid="ind-repeat-causes">
              {t('incidentInv.repeat_causes')}: {d.repeat_root_causes.map((r) => `${r.category} (${r.count})`).join(' · ')}
            </p>
          )}
        </>
      )}
    </section>
  );
}
