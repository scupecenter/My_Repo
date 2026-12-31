import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  information_assets: Array<Record<string, unknown>>;
  vulnerabilities: Array<Record<string, unknown>>;
  security_controls: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-23: Security — Information assets, Weaknesses, Control evidence. */
export function InformationSecurityPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['isms'], retry: false,
    queryFn: () => api.get<Dashboard>('/settings/isms/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['isms'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Information security maintained' } });
  const saveAsset = useMutation({
    mutationFn: () => post('/settings/isms/information-assets', {
      code: form.asset_code || undefined, name: form.asset_name || '',
      classification: form.classification || 'internal',
      location: form.location || '', personal_data_ref: form.personal_data_ref || undefined,
      supplier: form.supplier || '',
    }), onSettled: invalidate,
  });
  const importReport = useMutation({
    mutationFn: () => post('/settings/isms/vulnerabilities/import', {
      source: form.source || 'scan', format: form.format || 'json',
      content: form.content || '[]',
    }), onSettled: invalidate,
  });
  const verify = useMutation({
    mutationFn: (id: string) => post(`/settings/isms/vulnerabilities/${id}/verify`,
      { result: 'pass' }), onSettled: invalidate,
  });
  const saveControl = useMutation({
    mutationFn: () => post('/settings/isms/controls', {
      code: form.control_code || undefined, name: form.control_name || '',
      evidence_source: form.evidence_source || 'system',
    }), onSettled: invalidate,
  });
  const refresh = useMutation({
    mutationFn: () => post('/settings/isms/controls/refresh-evidence', {}),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat23-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat23-isms">
      <h2 className="font-bold">{t('feat23.title')}</h2>
      <p className="text-sm text-mute">{t('feat23.kpi_line', {
        overdue: String(d.kpi.overdue_high ?? 0),
        fresh: String(d.kpi.controls_fresh_pct ?? 0),
      })}</p>
      <h3 className="font-semibold">{t('feat23.assets')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('asset_code', t('feat23.code'))}
        {field('asset_name', t('feat23.name'))}
        {field('classification', t('feat23.classification'))}
        {field('location', t('feat23.location'))}
        {field('personal_data_ref', t('feat23.personal_data'))}
        {field('supplier', t('feat23.supplier'))}
      </div>
      <button type="button" className="btn" data-testid="feat23-save-asset"
        onClick={() => saveAsset.mutate()}>{t('feat23.save_asset')}</button>
      <ul className="space-y-1 text-sm">
        {d.information_assets.map((a) => (
          <li key={String(a.id)}>{String(a.code)} · {String(a.name)}
            {' · '}{String(a.classification)} · {String(a.location)}</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat23.weaknesses')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('source', t('feat23.source'))}
        {field('format', t('feat23.format'))}
      </div>
      <label className="block text-sm">{t('feat23.report')}
        <textarea className="input mt-1 w-full" rows={4} data-testid="feat23-content"
          value={form.content ?? ''}
          onChange={(e) => setForm({ ...form, content: e.target.value })} />
      </label>
      <button type="button" className="btn" data-testid="feat23-import"
        onClick={() => importReport.mutate()}>{t('feat23.import')}</button>
      <ul className="space-y-1 text-sm">
        {d.vulnerabilities.map((v) => (
          <li key={String(v.id)} data-testid={`feat23-vuln-${String(v.code)}`}>
            {String(v.title)} · {String(v.severity)} · {String(v.state)}
            {' · '}{t('feat23.due')} {String(v.due_at ?? '—')}
            {v.state === 'fixed' && (
              <button type="button" className="btn ms-2 px-2 py-1 text-xs"
                onClick={() => verify.mutate(String(v.id))}>{t('feat23.verify')}</button>
            )}
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat23.controls')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('control_code', t('feat23.code'))}
        {field('control_name', t('feat23.name'))}
        {field('evidence_source', t('feat23.evidence_source'))}
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="feat23-save-control"
          onClick={() => saveControl.mutate()}>{t('feat23.save_control')}</button>
        <button type="button" className="btn" data-testid="feat23-refresh"
          onClick={() => refresh.mutate()}>{t('feat23.refresh_evidence')}</button>
      </div>
      <ul className="space-y-1 text-sm">
        {d.security_controls.map((c) => (
          <li key={String(c.id)}>{String(c.code)} · {String(c.name)}
            {' · '}{String(c.evidence_source)} · {String(c.evidence_at ?? '—')}</li>
        ))}
      </ul>
    </section>
  );
}
