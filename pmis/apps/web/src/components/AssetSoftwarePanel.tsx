import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  catalogue: Array<Record<string, unknown>>;
  asset_software: Array<Record<string, unknown>>;
  configs: Array<Record<string, unknown>>;
  jobs: Array<Record<string, unknown>>;
  kpi: Record<string, number>;
}

/** FEAT-19: Assets > Software compliance; Configuration tab data with
 *  difference view against the approved backup. */
export function AssetSoftwarePanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['assetSoftware'], retry: false,
    queryFn: () => api.get<Dashboard>('/assets/software'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['assetSoftware'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Software compliance maintained' } });
  const saveCatalogue = useMutation({
    mutationFn: () => post('/assets/software/catalogue', {
      vendor: form.vendor, model: form.model, version: form.version,
      released: form.released || undefined, support_end: form.support_end || undefined,
      status: form.status || 'supported',
    }), onSettled: invalidate,
  });
  const assign = useMutation({
    mutationFn: () => post('/assets/software/assign', {
      asset_id: form.asset_id, catalogue_id: form.catalogue_id,
    }), onSettled: invalidate,
  });
  const saveConfig = useMutation({
    mutationFn: () => post(`/assets/${form.asset_id}/configs`, {
      asset_id: form.asset_id, file_name: form.file_name || '', hash: form.hash,
      is_approved: form.is_approved === 'true',
      approved_network_change_ref: form.approved_network_change_ref || undefined,
    }), onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat19-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="feat19-asset-software">
      <h3 className="font-semibold">{t('feat19.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat19.kpi_line', {
          approved: d.kpi.assets_on_approved_pct, out: d.kpi.assets_out_of_support,
          r90: d.kpi.radar_90, r180: d.kpi.radar_180, r365: d.kpi.radar_365,
        })}
      </p>
      <ul className="space-y-1 text-sm">
        {d.catalogue.map((c, i) => (
          <li key={String(c.id ?? i)}>
            {String(c.vendor)} {String(c.model)} {String(c.version)} · {String(c.status)}
            {' · '}{t('feat19.support_end')} {String(c.support_end ?? '—')}
            {c.radar_days !== null && c.radar_days !== undefined
              ? ` · ${t('feat19.radar')} ${String(c.radar_days)}` : ''}
            {' · '}{String(c.assets)} {t('feat19.assets')}
          </li>
        ))}
      </ul>
      <ul className="space-y-1 text-sm">
        {d.asset_software.slice(0, 100).map((a, i) => (
          <li key={i}>
            {String(a.code)} · {String(a.vendor)} {String(a.version)}
            {' · '}{a.approved ? t('feat19.approved') : t('feat19.unapproved')}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {field('vendor', t('feat19.vendor'))}
        {field('model', t('feat19.model'))}
        {field('version', t('feat19.version'))}
        {field('support_end', t('feat19.support_end'))}
        {field('status', t('feat19.status'))}
        <button type="button" className="btn" onClick={() => saveCatalogue.mutate()}>
          {t('feat19.save_catalogue')}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field('asset_id', t('feat19.asset_id'))}
        {field('catalogue_id', t('feat19.catalogue_id'))}
        <button type="button" className="btn" onClick={() => assign.mutate()}>
          {t('feat19.assign')}
        </button>
      </div>
      <h4 className="font-semibold">{t('feat19.configuration')}</h4>
      <ul className="space-y-1 text-sm">
        {d.configs.slice(0, 100).map((c, i) => (
          <li key={String(c.id ?? i)}>
            {String(c.file_name)} · {String(c.hash).slice(0, 12)} · {String(c.difference)}
            {c.is_approved ? ` · ${t('feat19.approved')}` : ''}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {field('file_name', t('feat19.file_name'))}
        {field('hash', t('feat19.hash'))}
        {field('approved_network_change_ref', t('feat19.network_change'))}
        <button type="button" className="btn" onClick={() => saveConfig.mutate()}>
          {t('feat19.save_config')}
        </button>
      </div>
      <ul className="space-y-1 text-sm">
        {d.jobs.map((j, i) => (
          <li key={String(j.id ?? i)}>{String(j.kind)} · {String(j.state)} · {String(j.title)}</li>
        ))}
      </ul>
    </section>
  );
}
