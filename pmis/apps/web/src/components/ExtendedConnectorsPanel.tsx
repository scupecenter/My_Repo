import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  catalogue: Array<Record<string, unknown>>;
  configs: Array<Record<string, unknown>>;
  runs: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** CON-13: one card each, same form and gate, protocol test first. */
export function ExtendedConnectorsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['con13'], retry: false,
    queryFn: () => api.get<Dashboard>(
      '/settings/integrations/connections/extended/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['con13'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Extended connector maintained' } });
  const save = useMutation({
    mutationFn: () => post('/settings/integrations/connections/extended/configs', {
      kind: form.kind || 'gis_server', code: form.code || undefined,
      name: form.name || '', config: JSON.parse(form.config || '{}') as unknown,
      secret_ref: form.secret_ref || undefined, state: form.state || 'draft',
    }), onSettled: invalidate,
  });
  const test = useMutation({
    mutationFn: (code: string) => post(
      '/settings/integrations/connections/extended/test',
      { code, probe_ok: form.probe_ok === 'true', probe_detail: form.probe_detail || '' }),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`con13-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="con13-extended-connectors">
      <h2 className="font-bold">{t('con13.title')}</h2>
      <p className="text-sm text-mute">{t('con13.kpi_line', {
        kinds: String(d.kpi.kinds ?? 0), configs: String(d.kpi.configs ?? 0),
        enabled: String(d.kpi.enabled ?? 0), records: String(d.kpi.records ?? 0),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('kind', t('con13.kind'))}
        {field('code', t('con13.code'))}
        {field('name', t('con13.name'))}
        {field('config', t('con13.config'))}
        {field('secret_ref', t('con13.secret_ref'))}
        {field('state', t('con13.state'))}
        {field('probe_ok', t('con13.probe_ok'))}
        {field('probe_detail', t('con13.probe_detail'))}
      </div>
      <button type="button" className="btn" data-testid="con13-save"
        onClick={() => save.mutate()}>{t('con13.save')}</button>
      <h3 className="font-semibold">{t('con13.catalogue')}</h3>
      <ul className="space-y-1 text-sm">
        {d.catalogue.map((c) => (
          <li key={String(c.kind)}>{String(c.name_en)} · {String(c.protocol)}
            {' · '}{String(c.direction)}</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('con13.configs')}</h3>
      <ul className="space-y-1 text-sm">
        {d.configs.map((c) => (
          <li key={String(c.id)}>{String(c.code)} · {String(c.kind)}
            {' · '}{String(c.state)} · {t('con13.last_test')}: {String(c.last_test_ok ?? '-')}
            <button type="button" className="btn ms-2" data-testid="con13-test"
              onClick={() => test.mutate(String(c.code))}>{t('con13.test')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
