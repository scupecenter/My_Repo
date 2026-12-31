import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  exchanges: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-24: Schedule exchange — import/export MSPDI and XER, quality, compare. */
export function ScheduleExchangePanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [result, setResult] = useState('');
  const q = useQuery({
    queryKey: ['schedule-exchange'], retry: false,
    queryFn: () => api.get<Dashboard>('/pmo/schedule-exchange/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['schedule-exchange'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post<Record<string, unknown>>(path,
      { body: { ...body, reason: 'Schedule exchange maintained' } });
  const preview = useMutation({
    mutationFn: () => post('/pmo/schedule-exchange/preview', {
      format: form.format || 'mspdi', file_name: form.file_name || '',
      plan_id: form.plan_id || undefined, content: form.content || '',
    }),
    onSuccess: (r) => setResult(JSON.stringify(r.quality ?? r)),
    onSettled: invalidate,
  });
  const decide = useMutation({
    mutationFn: (id: string) => post(`/pmo/schedule-exchange/${id}/decide`,
      { decision: 'approve', site_code: form.site_code || undefined }),
    onSettled: invalidate,
  });
  const exportPlan = useMutation({
    mutationFn: () => post('/pmo/schedule-exchange/export', {
      format: form.format || 'xer', content: form.content || '',
    }),
    onSuccess: (r) => setResult(String(r.content ?? '')),
  });
  const compare = useMutation({
    mutationFn: () => post('/pmo/schedule-exchange/compare', {
      format: form.format || 'mspdi', contractor: form.content || '',
      internal: form.internal || '',
    }),
    onSuccess: (r) => setResult(JSON.stringify(r.differences ?? r)),
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat24-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat24-schedule">
      <h2 className="font-bold">{t('feat24.title')}</h2>
      <p className="text-sm text-mute">{t('feat24.kpi_line', {
        exchanges: String(d.kpi.exchanges ?? 0),
        score: String(d.kpi.average_score ?? 0),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('format', t('feat24.format'))}
        {field('file_name', t('feat24.file_name'))}
        {field('plan_id', t('feat24.plan_id'))}
        {field('site_code', t('feat24.site_code'))}
      </div>
      <label className="block text-sm">{t('feat24.contractor_plan')}
        <textarea className="input mt-1 w-full" rows={5} data-testid="feat24-content"
          value={form.content ?? ''}
          onChange={(e) => setForm({ ...form, content: e.target.value })} />
      </label>
      <label className="block text-sm">{t('feat24.internal_plan')}
        <textarea className="input mt-1 w-full" rows={3} data-testid="feat24-internal"
          value={form.internal ?? ''}
          onChange={(e) => setForm({ ...form, internal: e.target.value })} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="feat24-preview"
          onClick={() => preview.mutate()}>{t('feat24.preview_quality')}</button>
        <button type="button" className="btn" data-testid="feat24-export"
          onClick={() => exportPlan.mutate()}>{t('feat24.export')}</button>
        <button type="button" className="btn" data-testid="feat24-compare"
          onClick={() => compare.mutate()}>{t('feat24.compare')}</button>
      </div>
      {result && <pre className="overflow-x-auto text-xs" data-testid="feat24-result">{result}</pre>}
      <ul className="space-y-1 text-sm">
        {d.exchanges.map((x) => (
          <li key={String(x.id)} data-testid={`feat24-exchange-${String(x.code)}`}>
            {String(x.code)} · {String(x.format)} · {String(x.task_count)}
            {' · '}{t('feat24.score')} {String(x.score ?? '—')} · {String(x.state)}
            {x.state === 'preview' && (
              <button type="button" className="btn ms-2 px-2 py-1 text-xs"
                onClick={() => decide.mutate(String(x.id))}>{t('feat24.approve_apply')}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
