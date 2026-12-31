import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  spectrum_licences: Array<Record<string, unknown>>;
  station_licences: Array<Record<string, unknown>>;
  emission_assessments: Array<Record<string, unknown>>;
  fee_drafts: Array<Record<string, unknown>>;
  kpi: { sites_with_valid_licence: number; licences_expiring_90d: number; fees_due: number };
}
interface Check {
  valid: boolean;
  missing: Array<{ record: string; detail: string }>;
}

/** FEAT-08 Regulatory: Spectrum, Station licences, Emission, fees, site badge check. */
export function SpectrumPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'spectrum' | 'station' | 'emission' | 'fees'>('spectrum');
  const [siteId, setSiteId] = useState('');
  const q = useQuery({
    queryKey: ['spectrumLicences'], retry: false,
    queryFn: () => api.get<Dashboard>('/spectrum'),
  });
  const check = useQuery({
    queryKey: ['spectrumCheck', siteId], retry: false, enabled: siteId.length >= 36,
    queryFn: () => api.get<Check>(`/spectrum/check?site=${siteId}`),
  });
  const feeDrafts = useMutation({
    mutationFn: () => api.post('/spectrum/fee-drafts',
      { body: { lead_days: 90, reason: 'Spectrum fee invoice drafts' } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['spectrumLicences'] }),
  });
  if (!q.data) return null;
  const d = q.data;
  const rows = tab === 'spectrum' ? d.spectrum_licences
    : tab === 'station' ? d.station_licences
    : tab === 'emission' ? d.emission_assessments : d.fee_drafts;
  return (
    <section className="card space-y-3 p-4" data-testid="feat08-spectrum">
      <h3 className="font-semibold">{t('feat08.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat08.kpi_line', {
          sites: d.kpi.sites_with_valid_licence,
          expiring: d.kpi.licences_expiring_90d, fees: d.kpi.fees_due,
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {(['spectrum', 'station', 'emission', 'fees'] as const).map((k) => (
          <button key={k} type="button" className="btn" data-testid={`feat08-tab-${k}`}
            onClick={() => setTab(k)}>{t(`feat08.tab_${k}`)}</button>
        ))}
        {tab === 'fees' && (
          <button type="button" className="btn" onClick={() => feeDrafts.mutate()}>
            {t('feat08.fee_drafts_create')}
          </button>
        )}
      </div>
      <ul className="space-y-1 text-sm">
        {rows.slice(0, 100).map((r, i) => (
          <li key={String(r.id ?? i)}>
            {Object.entries(r).filter(([, v]) => v != null).slice(0, 7)
              .map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" value={siteId} onChange={(e) => setSiteId(e.target.value)}
          placeholder={t('feat08.site_id')} data-testid="feat08-site" />
        {check.data && (
          <span className="text-sm" data-testid="feat08-badge">
            {check.data.valid ? t('feat08.valid') : t('feat08.missing', {
              records: check.data.missing.map((m) => m.record).join(', '),
            })}
          </span>
        )}
      </div>
    </section>
  );
}
