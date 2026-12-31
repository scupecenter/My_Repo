import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  sources: Array<Record<string, unknown>>;
  deliveries: Array<Record<string, unknown>>;
  bills: Array<Record<string, unknown>>;
  battery_tests: Array<Record<string, unknown>>;
  anomalies: Array<Record<string, unknown>>;
  trips: Array<Record<string, unknown>>;
  summary: {
    diesel_litres: number; grid_kwh: number; energy_cost: number;
    litres_per_kwh: number | null; fuel_loss_pct: number | null;
    co2e_kg: number; open_anomalies: number;
  };
}

/** FEAT-11 Energy menu: Site balance, Deliveries, Bills, Generators, Batteries. */
export function EnergyPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'balance' | 'deliveries' | 'bills' | 'generators' | 'batteries'>('balance');
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['energyControl'], retry: false,
    queryFn: () => api.get<Dashboard>('/energy'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['energyControl'] });
  const delivery = useMutation({
    mutationFn: () => api.post('/energy/deliveries', {
      body: {
        site_id: form.site_id, litres_received: Number(form.litres_received),
        level_before_pct: Number(form.level_before_pct),
        level_after_pct: Number(form.level_after_pct),
        tank_capacity_litres: Number(form.tank_capacity_litres),
        latitude: form.latitude ? Number(form.latitude) : undefined,
        longitude: form.longitude ? Number(form.longitude) : undefined,
        reason: 'Fuel delivery recorded at site',
      },
    }),
    onSettled: invalidate,
  });
  const forecast = useMutation({
    mutationFn: () => api.post('/energy/low-level-forecast',
      { body: { reason: 'Low level delivery forecast' } }),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const rows = tab === 'deliveries' ? d.deliveries
    : tab === 'bills' ? d.bills
    : tab === 'batteries' ? d.battery_tests
    : tab === 'generators'
      ? d.sources.filter((s) => s.kind === 'generator')
      : d.sources;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat11-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="feat11-energy">
      <h3 className="font-semibold">{t('feat11.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat11.kpi_line', {
          litres: d.summary.diesel_litres, kwh: d.summary.grid_kwh,
          loss: d.summary.fuel_loss_pct ?? '—', cost: d.summary.energy_cost,
          co2: d.summary.co2e_kg, anomalies: d.summary.open_anomalies,
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {(['balance', 'deliveries', 'bills', 'generators', 'batteries'] as const).map((k) => (
          <button key={k} type="button" className="btn" data-testid={`feat11-tab-${k}`}
            onClick={() => setTab(k)}>{t(`feat11.tab_${k}`)}</button>
        ))}
        <button type="button" className="btn" onClick={() => forecast.mutate()}>
          {t('feat11.forecast')}
        </button>
      </div>
      {d.anomalies.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="feat11-anomalies">
          {d.anomalies.map((a, i) => (
            <li key={String(a.id ?? i)}>{String(a.kind)} · {String(a.detail ?? '')}</li>
          ))}
        </ul>
      )}
      <ul className="space-y-1 text-sm">
        {rows.slice(0, 100).map((r, i) => (
          <li key={String(r.id ?? i)}>
            {Object.entries(r).filter(([, v]) => v != null).slice(0, 7)
              .map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}
          </li>
        ))}
      </ul>
      {tab === 'deliveries' && (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t('feat11.delivery_form')}</p>
          <div className="flex flex-wrap gap-2">
            {field('site_id', t('feat11.site_id'))}
            {field('litres_received', t('feat11.litres_received'))}
            {field('level_before_pct', t('feat11.level_before'))}
            {field('level_after_pct', t('feat11.level_after'))}
            {field('tank_capacity_litres', t('feat11.tank_capacity'))}
            {field('latitude', t('feat11.latitude'))}
            {field('longitude', t('feat11.longitude'))}
          </div>
          <button type="button" className="btn" onClick={() => delivery.mutate()}>
            {t('feat11.delivery_save')}
          </button>
        </div>
      )}
    </section>
  );
}
