import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  programme: Array<Record<string, unknown>>;
  findings: Array<Record<string, unknown>>;
  obligations: Array<Record<string, unknown>>;
  reviews: Array<Record<string, unknown>>;
  kpi: Record<string, number>;
}

/** FEAT-21: Management system — Programme, Findings, Obligations, Reviews. */
export function ManagementSystemPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['ims'], retry: false,
    queryFn: () => api.get<Dashboard>('/ims/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['ims'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Management system maintained' } });
  const saveProgramme = useMutation({
    mutationFn: () => post('/ims/programme', {
      code: form.programme_code || undefined, scope: form.scope || '',
      practice_area: form.practice_area || '', lead_unit: form.lead_unit || '',
      auditee_unit: form.auditee_unit || '', planned_at: form.planned_at || undefined,
      checklist_form_id: form.checklist_form_id || undefined,
    }), onSettled: invalidate,
  });
  const saveFinding = useMutation({
    mutationFn: () => post('/ims/findings', {
      code: form.finding_code || undefined, clause_ref: form.clause_ref || '',
      clause_text: form.clause_text || '', grade: form.grade || 'minor',
      description: form.description || '', due_at: form.due_at || undefined,
    }), onSettled: invalidate,
  });
  const closeFinding = useMutation({
    mutationFn: (id: string) => post(`/ims/findings/${id}/close`,
      { effectiveness_result: 'pass' }), onSettled: invalidate,
  });
  const saveObligation = useMutation({
    mutationFn: () => post('/ims/obligations', {
      code: form.obligation_code || undefined, source: form.source || '',
      requirement: form.requirement || '', control_text: form.control_text || '',
      evidence_source: form.evidence_source || 'manual',
      interval_days: Number(form.interval_days || 90),
    }), onSettled: invalidate,
  });
  const checkObligation = useMutation({
    mutationFn: (id: string) => post(`/ims/obligations/${id}/check`, {}),
    onSettled: invalidate,
  });
  const saveReview = useMutation({
    mutationFn: () => post('/ims/reviews', {
      code: form.review_code || undefined, decisions: form.decisions || '',
    }), onSettled: invalidate,
  });
  const pack = useMutation({
    mutationFn: (id: string) => post(`/ims/reviews/${id}/pack`, {}),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat21-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="feat21-management-system">
      <h3 className="font-semibold">{t('feat21.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat21.kpi_line', {
          onPlan: d.kpi.audits_on_plan, total: d.kpi.audits_total,
          overdue: d.kpi.findings_overdue, repeat: d.kpi.repeat_findings,
        })}
      </p>
      <h4 className="font-semibold">{t('feat21.programme')}</h4>
      <ul className="space-y-1 text-sm">
        {d.programme.map((p, i) => (
          <li key={String(p.id ?? i)}>
            {String(p.code)} · {String(p.practice_area)} · {String(p.lead_unit)} → {String(p.auditee_unit)}
            {' · '}{String(p.status)}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {field('programme_code', t('feat21.code'))}
        {field('practice_area', t('feat21.practice_area'))}
        {field('lead_unit', t('feat21.lead_unit'))}
        {field('auditee_unit', t('feat21.auditee_unit'))}
        {field('planned_at', t('feat21.planned_at'))}
        <button type="button" className="btn" onClick={() => saveProgramme.mutate()}>
          {t('feat21.save_programme')}
        </button>
      </div>
      <h4 className="font-semibold">{t('feat21.findings')}</h4>
      <ul className="space-y-1 text-sm">
        {d.findings.map((f, i) => (
          <li key={String(f.id ?? i)}>
            {String(f.code)} · {String(f.grade)} · {String(f.clause_ref)} · {String(f.state)}
            {f.overdue ? ` · ${t('feat21.overdue')} ${String(f.escalation_level)}` : ''}
            <button type="button" className="btn ms-2"
              onClick={() => closeFinding.mutate(String(f.id))}>
              {t('feat21.close_effectiveness')}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {field('finding_code', t('feat21.code'))}
        {field('clause_ref', t('feat21.clause_ref'))}
        {field('clause_text', t('feat21.clause_text'))}
        {field('grade', t('feat21.grade'))}
        {field('description', t('feat21.description'))}
        <button type="button" className="btn" onClick={() => saveFinding.mutate()}>
          {t('feat21.save_finding')}
        </button>
      </div>
      <h4 className="font-semibold">{t('feat21.obligations')}</h4>
      <ul className="space-y-1 text-sm">
        {d.obligations.map((o, i) => (
          <li key={String(o.id ?? i)}>
            {String(o.code)} · {String(o.source)} · {t('feat21.next_check')} {String(o.next_check_at ?? '—')}
            <button type="button" className="btn ms-2"
              onClick={() => checkObligation.mutate(String(o.id))}>
              {t('feat21.check_evidence')}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {field('obligation_code', t('feat21.code'))}
        {field('source', t('feat21.source'))}
        {field('requirement', t('feat21.requirement'))}
        {field('evidence_source', t('feat21.evidence_source'))}
        <button type="button" className="btn" onClick={() => saveObligation.mutate()}>
          {t('feat21.save_obligation')}
        </button>
      </div>
      <h4 className="font-semibold">{t('feat21.reviews')}</h4>
      <ul className="space-y-1 text-sm">
        {d.reviews.map((r, i) => (
          <li key={String(r.id ?? i)}>
            {String(r.code)} · {String(r.review_date)} · {String(r.status)}
            <button type="button" className="btn ms-2" onClick={() => pack.mutate(String(r.id))}>
              {t('feat21.review_pack')}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {field('review_code', t('feat21.code'))}
        {field('decisions', t('feat21.decisions'))}
        <button type="button" className="btn" onClick={() => saveReview.mutate()}>
          {t('feat21.save_review')}
        </button>
      </div>
    </section>
  );
}
