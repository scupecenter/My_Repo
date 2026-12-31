import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  runs: Array<Record<string, unknown>>;
  proposals: Array<Record<string, unknown>>;
  kpi: Record<string, unknown>;
}

/** FEAT-26: Automatic field dispatch — skill, stock, permit, vehicle, route. */
export function FieldDispatchPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['dispatch'], retry: false,
    queryFn: () => api.get<Dashboard>('/dispatch/dashboard'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['dispatch'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post<Record<string, unknown>>(path,
      { body: { ...body, reason: 'Field dispatch maintained' } });
  const saveRun = useMutation({
    mutationFn: () => post('/dispatch/runs', {
      code: form.run_code || undefined, run_date: form.run_date || undefined,
      region: form.region || '',
      candidates: [{
        work_kind: form.work_kind || 'ticket', work_id: form.work_id || '',
        required_skill: form.required_skill || '',
        tower_work: form.tower_work === 'true',
        team_id: form.team_id || '', person_name: form.person_name || '',
        skill_valid_until: form.skill_valid_until || undefined,
        certificate_valid_until: form.certificate_valid_until || undefined,
        permit_valid: form.permit_valid === 'true',
        access_valid: form.access_valid === 'true',
        parts_reserved: form.parts_reserved === 'true',
        vehicle_id: form.vehicle_id || '',
        vehicle_legal: form.vehicle_legal === 'true',
        weather_ok: form.weather_ok !== 'false',
        hours_used: Number(form.hours_used || 0),
        hours_limit: Number(form.hours_limit || 12),
        travel_km: Number(form.travel_km || 0),
        load_count: Number(form.load_count || 0),
      }],
    }), onSettled: invalidate,
  });
  const evaluate = useMutation({
    mutationFn: (id: string) => post(`/dispatch/runs/${id}/evaluate`, {}),
    onSettled: invalidate,
  });
  const accept = useMutation({
    mutationFn: (id: string) => post(`/dispatch/proposals/${id}/accept`, {}),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat26-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="feat26-dispatch">
      <h2 className="font-bold">{t('feat26.title')}</h2>
      <p className="text-sm text-mute">{t('feat26.kpi_line', {
        proposed: String(d.kpi.proposed ?? 0),
        blocked: String(d.kpi.blocked ?? 0),
        accepted: String(d.kpi.accepted ?? 0),
      })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('run_code', t('feat26.code'))}
        {field('run_date', t('feat26.run_date'))}
        {field('region', t('feat26.region'))}
        {field('work_id', t('feat26.work'))}
        {field('required_skill', t('feat26.required_skill'))}
        {field('tower_work', t('feat26.tower_work'))}
        {field('team_id', t('feat26.team'))}
        {field('person_name', t('feat26.person'))}
        {field('skill_valid_until', t('feat26.skill_valid_until'))}
        {field('certificate_valid_until', t('feat26.certificate_valid_until'))}
        {field('permit_valid', t('feat26.permit'))}
        {field('access_valid', t('feat26.access'))}
        {field('parts_reserved', t('feat26.parts'))}
        {field('vehicle_id', t('feat26.vehicle'))}
        {field('vehicle_legal', t('feat26.vehicle_legal'))}
        {field('weather_ok', t('feat26.weather'))}
        {field('hours_used', t('feat26.hours_used'))}
        {field('travel_km', t('feat26.travel_km'))}
        {field('load_count', t('feat26.load'))}
      </div>
      <button type="button" className="btn" data-testid="feat26-save-run"
        onClick={() => saveRun.mutate()}>{t('feat26.save_run')}</button>
      <ul className="space-y-1 text-sm">
        {d.runs.map((r) => (
          <li key={String(r.id)} data-testid={`feat26-run-${String(r.code)}`}>
            {String(r.code)} · {String(r.run_date)} · {String(r.region)}
            {' · '}{String(r.status)}
            <button type="button" className="btn ms-2 px-2 py-1 text-xs"
              onClick={() => evaluate.mutate(String(r.id))}>{t('feat26.evaluate')}</button>
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">{t('feat26.proposals')}</h3>
      <ul className="space-y-1 text-sm">
        {d.proposals.map((p) => (
          <li key={String(p.id)} data-testid={`feat26-proposal-${String(p.work_id)}`}>
            {String(p.work_id)} · {String(p.person_name)} · {String(p.team_id)}
            {' · '}{String(p.vehicle_id)} · {t('feat26.score')} {String(p.score)}
            {' · '}{String(p.state)}
            {Array.isArray(p.blocked_reasons) && p.blocked_reasons.length > 0 && (
              <span> · {t('feat26.blocked')}: {p.blocked_reasons.join(', ')}</span>
            )}
            {p.state === 'proposed' && (
              <button type="button" className="btn ms-2 px-2 py-1 text-xs"
                onClick={() => accept.mutate(String(p.id))}>{t('feat26.accept_all')}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
