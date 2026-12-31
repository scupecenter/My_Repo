import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  aspects: Array<Record<string, unknown>>;
  waste_transfers: Array<Record<string, unknown>>;
  transfers_without_manifest: Array<Record<string, unknown>>;
  calculations: Array<Record<string, unknown>>;
  trend: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-25: ESG page — Sources, Waste, Trend. */
export function EnvironmentPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['esg'], retry: false,
    queryFn: () => api.get<Dashboard>('/esg/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['esg'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Environment maintained' } });
  const saveAspect = useMutation({
    mutationFn: () => post('/esg/aspects', {
      code: form.aspect_code || undefined, activity: form.activity || '',
      impact: form.impact || '', severity: Number(form.severity || 1),
      likelihood: Number(form.likelihood || 1), control_text: form.control_text || '',
    }), onSettled: invalidate,
  });
  const saveTransfer = useMutation({
    mutationFn: () => post('/esg/waste-transfers', {
      code: form.transfer_code || undefined, waste_type: form.waste_type || 'battery',
      kg: Number(form.kg || 0), recycled_kg: Number(form.recycled_kg || 0),
      hauler: form.hauler || '', facility: form.facility || '',
      manifest_ref: form.manifest_ref || undefined,
      shipped_at: form.shipped_at || undefined,
      received_at: form.received_at || undefined, state: 'shipped',
    }), onSettled: invalidate,
  });
  const closeTransfer = useMutation({
    mutationFn: (id: string) => post(`/esg/waste-transfers/${id}/close`,
      { manifest_ref: form.manifest_ref || undefined,
        received_at: form.received_at || undefined }),
    onSettled: invalidate,
  });
  const saveFactor = useMutation({
    mutationFn: () => post('/esg/factors', {
      source_kind: form.source_kind || 'diesel',
      factor_kg_co2e: Number(form.factor || 0),
      valid_from: form.valid_from || undefined, unit: form.unit || 'litre',
    }), onSettled: invalidate,
  });
  const saveReading = useMutation({
    mutationFn: () => post('/esg/readings', {
      source_kind: form.source_kind || 'diesel',
      quantity: Number(form.quantity || 0), unit: form.unit || 'litre',
      period_from: form.period_from || undefined,
      period_to: form.period_to || undefined,
      source_ref: form.source_ref || `reading-${form.period_from ?? ''}`,
    }), onSettled: invalidate,
  });
  const calculate = useMutation({
    mutationFn: () => post('/esg/calculate', {
      period_from: form.period_from || undefined,
      period_to: form.period_to || undefined,
    }), onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat25-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat25-esg">
      <h2 className="font-bold">{t('feat25.title')}</h2>
      <p className="text-sm text-mute">{t('feat25.kpi_line', {
        co2e: String(d.kpi.co2e_kg ?? 0),
        recycled: String(d.kpi.recycled_pct ?? 0),
        missing: String(d.kpi.transfers_without_manifest ?? 0),
      })}</p>
      <h3 className="font-semibold">{t('feat25.aspects')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('aspect_code', t('feat25.code'))}
        {field('activity', t('feat25.activity'))}
        {field('impact', t('feat25.impact'))}
        {field('severity', t('feat25.severity'))}
        {field('likelihood', t('feat25.likelihood'))}
        {field('control_text', t('feat25.control'))}
      </div>
      <button type="button" className="btn" data-testid="feat25-save-aspect"
        onClick={() => saveAspect.mutate()}>{t('feat25.save_aspect')}</button>
      <ul className="space-y-1 text-sm">
        {d.aspects.map((a) => (
          <li key={String(a.id)}>{String(a.activity)} · {String(a.impact)}
            {' · '}{t('feat25.score')} {String(a.score)}</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat25.waste')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('transfer_code', t('feat25.code'))}
        {field('waste_type', t('feat25.waste_type'))}
        {field('kg', t('feat25.kg'))}
        {field('recycled_kg', t('feat25.recycled_kg'))}
        {field('hauler', t('feat25.hauler'))}
        {field('facility', t('feat25.facility'))}
        {field('manifest_ref', t('feat25.manifest'))}
        {field('shipped_at', t('feat25.shipped_at'))}
        {field('received_at', t('feat25.received_at'))}
      </div>
      <button type="button" className="btn" data-testid="feat25-save-transfer"
        onClick={() => saveTransfer.mutate()}>{t('feat25.save_transfer')}</button>
      <ul className="space-y-1 text-sm">
        {d.waste_transfers.map((w) => (
          <li key={String(w.id)} data-testid={`feat25-transfer-${String(w.code)}`}>
            {String(w.code)} · {String(w.waste_type)} · {String(w.kg)} kg
            {' · '}{String(w.state)} · {String(w.manifest_ref ?? '—')}
            {w.state !== 'closed' && (
              <button type="button" className="btn ms-2 px-2 py-1 text-xs"
                onClick={() => closeTransfer.mutate(String(w.id))}>{t('feat25.close')}</button>
            )}
          </li>
        ))}
      </ul>
      <p className="text-sm" data-testid="feat25-missing-manifest">
        {t('feat25.missing_manifest')}: {d.transfers_without_manifest.length}
      </p>
      <h3 className="font-semibold">{t('feat25.sources')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('source_kind', t('feat25.source_kind'))}
        {field('factor', t('feat25.factor'))}
        {field('valid_from', t('feat25.valid_from'))}
        {field('unit', t('feat25.unit'))}
        {field('quantity', t('feat25.quantity'))}
        {field('source_ref', t('feat25.source_ref'))}
        {field('period_from', t('feat25.period_from'))}
        {field('period_to', t('feat25.period_to'))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="feat25-save-factor"
          onClick={() => saveFactor.mutate()}>{t('feat25.save_factor')}</button>
        <button type="button" className="btn" data-testid="feat25-save-reading"
          onClick={() => saveReading.mutate()}>{t('feat25.save_reading')}</button>
        <button type="button" className="btn" data-testid="feat25-calculate"
          onClick={() => calculate.mutate()}>{t('feat25.calculate')}</button>
      </div>
      <h3 className="font-semibold">{t('feat25.trend')}</h3>
      <ul className="space-y-1 text-sm">
        {d.trend.map((row, i) => (
          <li key={i}>{String(row.period_from)} → {String(row.period_to)}
            {' · '}{String(row.co2e_kg)} kg CO2e</li>
        ))}
      </ul>
    </section>
  );
}
