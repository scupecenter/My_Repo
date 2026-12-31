import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  series: Array<Record<string, unknown>>;
  partitions: string[];
  daily_chart: Array<Record<string, unknown>>;
  retention_runs: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-27: partitioned time-series store, roll-ups, BI daily feed. */
export function TimeSeriesPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['feat27'], retry: false,
    queryFn: () => api.get<Dashboard>('/data-hub/timeseries/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['feat27'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Time series maintained' } });
  const saveSeries = useMutation({
    mutationFn: () => post('/data-hub/timeseries/series', {
      code: form.code || undefined, source_kind: form.source_kind || 'telemetry',
      subject_kind: form.subject_kind || 'asset', unit: form.unit || '',
      retention_days: Number(form.retention_days || 400),
    }), onSettled: invalidate,
  });
  const ingest = useMutation({
    mutationFn: () => post('/data-hub/timeseries/ingest', {
      points: [{
        series_code: form.code || '', subject_ref: form.subject_ref || '',
        observed_at: form.observed_at || new Date().toISOString(),
        value: Number(form.value || 0), source_ref: form.source_ref || 'manual-entry',
      }],
    }), onSettled: invalidate,
  });
  const retention = useMutation({
    mutationFn: () => post('/data-hub/timeseries/retention', {}), onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat27-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat27-timeseries">
      <h2 className="font-bold">{t('feat27.title')}</h2>
      <p className="text-sm text-mute">{t('feat27.kpi_line', {
        series: String(d.kpi.series ?? 0),
        hourly: String(d.kpi.hourly_buckets ?? 0),
        daily: String(d.kpi.daily_buckets ?? 0),
        partitions: String(d.partitions.length),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('code', t('feat27.code'))}
        {field('source_kind', t('feat27.source_kind'))}
        {field('subject_kind', t('feat27.subject_kind'))}
        {field('unit', t('feat27.unit'))}
        {field('retention_days', t('feat27.retention_days'))}
        {field('subject_ref', t('feat27.subject_ref'))}
        {field('observed_at', t('feat27.observed_at'))}
        {field('value', t('feat27.value'))}
        {field('source_ref', t('feat27.source_ref'))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="feat27-save-series"
          onClick={() => saveSeries.mutate()}>{t('feat27.save_series')}</button>
        <button type="button" className="btn" data-testid="feat27-ingest"
          onClick={() => ingest.mutate()}>{t('feat27.ingest')}</button>
        <button type="button" className="btn" data-testid="feat27-retention"
          onClick={() => retention.mutate()}>{t('feat27.retention')}</button>
      </div>
      <h3 className="font-semibold">{t('feat27.series')}</h3>
      <ul className="space-y-1 text-sm">
        {d.series.map((s) => (
          <li key={String(s.id)}>{String(s.code)} · {String(s.source_kind)}
            {' · '}{String(s.unit)} · {String(s.retention_days)}d</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat27.partitions')}</h3>
      <p className="text-sm">{d.partitions.join(', ')}</p>
      <h3 className="font-semibold">{t('feat27.daily_chart')}</h3>
      <ul className="space-y-1 text-sm">
        {d.daily_chart.slice(-31).map((r, i) => (
          <li key={i}>{String(r.bucket_day)} · {String(r.series_code)}
            {' · '}{t('feat27.avg')} {String(r.value_avg)} · n={String(r.points_count)}</li>
        ))}
      </ul>
    </section>
  );
}
