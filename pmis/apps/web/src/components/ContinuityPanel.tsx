import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  plans: Array<Record<string, unknown>>;
  exercises: Array<Record<string, unknown>>;
  overdue_plans: Array<Record<string, unknown>>;
  emergency_cards: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-22: Continuity — Plans, Exercises, Emergency cards, Overdue. */
export function ContinuityPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['continuity'], retry: false,
    queryFn: () => api.get<Dashboard>('/continuity/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['continuity'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Continuity maintained' } });
  const savePlan = useMutation({
    mutationFn: () => post('/continuity/plans', {
      code: form.plan_code || undefined, scope_kind: form.scope_kind || 'service',
      service_name: form.service_name || '', site_group: form.site_group || '',
      criticality: form.criticality || 'high',
      rto_minutes: Number(form.rto_minutes || 240),
      rpo_minutes: Number(form.rpo_minutes || 60),
      steps: form.steps ? form.steps.split('\n').filter(Boolean) : [],
      contacts: form.contacts ? form.contacts.split('\n').filter(Boolean) : [],
      state: 'active',
    }), onSettled: invalidate,
  });
  const saveExercise = useMutation({
    mutationFn: () => post('/continuity/exercises', {
      plan_code: form.exercise_plan_code || undefined,
      kind: form.exercise_kind || 'tabletop',
      performed_at: form.performed_at || undefined,
      achieved_rto_minutes: form.achieved_rto ? Number(form.achieved_rto) : undefined,
      achieved_rpo_minutes: form.achieved_rpo ? Number(form.achieved_rpo) : undefined,
      result: form.result || undefined, gaps: form.gaps || '',
    }), onSettled: invalidate,
  });
  const activate = useMutation({
    mutationFn: (id: string) => post(`/continuity/plans/${id}/activate`,
      { incident_ref: form.incident_ref || '' }), onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat22-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat22-continuity">
      <h2 className="font-bold">{t('feat22.title')}</h2>
      <p className="text-sm text-mute">{t('feat22.kpi_line', {
        pct: String(d.kpi.critical_tested_pct ?? 0),
        overdue: String(d.kpi.overdue ?? 0),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('plan_code', t('feat22.code'))}
        {field('service_name', t('feat22.service'))}
        {field('site_group', t('feat22.site_group'))}
        {field('criticality', t('feat22.criticality'))}
        {field('rto_minutes', t('feat22.rto'))}
        {field('rpo_minutes', t('feat22.rpo'))}
        {field('steps', t('feat22.steps'))}
        {field('contacts', t('feat22.contacts'))}
      </div>
      <button type="button" className="btn" data-testid="feat22-save-plan"
        onClick={() => savePlan.mutate()}>{t('feat22.save_plan')}</button>
      <ul className="space-y-1 text-sm">
        {d.plans.map((p) => (
          <li key={String(p.id)} data-testid={`feat22-plan-${String(p.code)}`}>
            {String(p.code)} · {String(p.service_name)} · {String(p.criticality)}
            {' · '}{t('feat22.next_test')} {String(p.next_test_at ?? '—')}
            <button type="button" className="btn ms-2 px-2 py-1 text-xs"
              onClick={() => activate.mutate(String(p.id))}>{t('feat22.activate')}</button>
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat22.exercises')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('exercise_plan_code', t('feat22.code'))}
        {field('exercise_kind', t('feat22.kind'))}
        {field('performed_at', t('feat22.performed_at'))}
        {field('achieved_rto', t('feat22.achieved_rto'))}
        {field('achieved_rpo', t('feat22.achieved_rpo'))}
        {field('result', t('feat22.result'))}
        {field('gaps', t('feat22.gaps'))}
        {field('incident_ref', t('feat22.incident_ref'))}
      </div>
      <button type="button" className="btn" data-testid="feat22-save-exercise"
        onClick={() => saveExercise.mutate()}>{t('feat22.save_exercise')}</button>
      <ul className="space-y-1 text-sm">
        {d.exercises.map((e) => (
          <li key={String(e.id)}>{String(e.code)} · {String(e.kind)}
            {' · '}{String(e.performed_at ?? '—')}
            {' · '}{t('feat22.achieved_rto')} {String(e.achieved_rto_minutes ?? '—')}</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat22.overdue')}</h3>
      <ul className="space-y-1 text-sm" data-testid="feat22-overdue">
        {d.overdue_plans.map((p) => (
          <li key={String(p.id)}>{String(p.code)} · {String(p.next_test_at ?? '—')}</li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat22.emergency_cards')}</h3>
      <div className="grid gap-2 sm:grid-cols-2" data-testid="feat22-cards">
        {d.emergency_cards.map((c) => (
          <article key={String(c.plan_id)} className="card p-3 text-sm">
            <b>{String(c.code)}</b> · {String(c.service_name)}
            <div>{t('feat22.contacts')}: {JSON.stringify(c.contacts)}</div>
            <div>{t('feat22.steps')}: {JSON.stringify(c.steps)}</div>
          </article>
        ))}
      </div>
    </section>
  );
}
