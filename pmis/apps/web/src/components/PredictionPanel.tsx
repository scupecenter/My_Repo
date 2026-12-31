import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  models: Array<Record<string, unknown>>;
  scores: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-28: failure, energy and On-Air prediction; proposals only. */
export function PredictionPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['feat28'], retry: false,
    queryFn: () => api.get<Dashboard>('/prediction/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['feat28'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Prediction maintained' } });
  const saveModel = useMutation({
    mutationFn: () => post('/prediction/models', {
      code: form.code || undefined, kind: form.kind || 'failure',
      version: Number(form.version || 1),
      features: JSON.parse(form.features || '[]') as unknown,
      status: form.status || 'draft',
    }), onSettled: invalidate,
  });
  const backtest = useMutation({
    mutationFn: () => post('/prediction/backtest', { model_code: form.code || '' }),
    onSettled: invalidate,
  });
  const score = useMutation({
    mutationFn: () => post('/prediction/score', {
      model_code: form.code || '', subject_kind: form.subject_kind || 'asset',
      subject_ref: form.subject_ref || '',
      inputs: JSON.parse(form.inputs || '{}') as unknown,
      proposal: form.proposal || '',
    }), onSettled: invalidate,
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: string }) =>
      post(`/prediction/scores/${v.id}/decide`, { decision: v.decision }),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat28-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat28-prediction">
      <h2 className="font-bold">{t('feat28.title')}</h2>
      <p className="text-sm text-mute">{t('feat28.kpi_line', {
        models: String(d.kpi.models ?? 0), enabled: String(d.kpi.enabled ?? 0),
        proposed: String(d.kpi.proposed ?? 0),
        high: String(d.kpi.high_or_critical ?? 0),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('code', t('feat28.code'))}
        {field('kind', t('feat28.kind'))}
        {field('version', t('feat28.version'))}
        {field('status', t('feat28.status'))}
        {field('features', t('feat28.features'))}
        {field('subject_kind', t('feat28.subject_kind'))}
        {field('subject_ref', t('feat28.subject_ref'))}
        {field('inputs', t('feat28.inputs'))}
        {field('proposal', t('feat28.proposal'))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="feat28-save-model"
          onClick={() => saveModel.mutate()}>{t('feat28.save_model')}</button>
        <button type="button" className="btn" data-testid="feat28-backtest"
          onClick={() => backtest.mutate()}>{t('feat28.backtest')}</button>
        <button type="button" className="btn" data-testid="feat28-score"
          onClick={() => score.mutate()}>{t('feat28.run_score')}</button>
      </div>
      <h3 className="font-semibold">{t('feat28.models')}</h3>
      <ul className="space-y-1 text-sm">
        {d.models.map((m) => (
          <li key={String(m.id)}>{String(m.code)} v{String(m.version)}
            {' · '}{String(m.kind)} · {String(m.status)}
            {' · '}{t('feat28.backtest_metric')} {String(m.backtest_metric ?? '-')}
            {' / '}{t('feat28.baseline')} {String(m.baseline_metric ?? '-')}</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat28.scores')}</h3>
      <ul className="space-y-2 text-sm">
        {d.scores.map((s) => (
          <li key={String(s.id)}>
            {String(s.subject_ref)} · {String(s.kind)} · {String(s.score)}
            {' · '}{String(s.band)} · {String(s.state)}
            <span className="block text-mute">
              {t('feat28.reasons')}: {(s.reasons as Array<Record<string, unknown>> ?? [])
                .map((r) => `${String(r.label_en)}=${String(r.value)} (${String(r.contribution)})`)
                .join(' · ')}
            </span>
            {s.state === 'proposed' && (
              <span className="flex gap-2">
                <button type="button" className="btn" data-testid="feat28-accept"
                  onClick={() => decide.mutate({ id: String(s.id), decision: 'accepted' })}>
                  {t('feat28.accept')}</button>
                <button type="button" className="btn" data-testid="feat28-dismiss"
                  onClick={() => decide.mutate({ id: String(s.id), decision: 'dismissed' })}>
                  {t('feat28.dismiss')}</button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
