import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  structures: Array<Record<string, unknown> & {
    loads?: Array<Record<string, unknown>>;
    height_bands?: Array<Record<string, unknown>>;
  }>;
  jobs: Array<Record<string, unknown>>;
  kpi: Record<string, number>;
}

/** FEAT-20: Structure tab data — height diagram, free positions, loads,
 *  assessments and the capacity check. */
export function StructuresPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [check, setCheck] = useState<Record<string, unknown> | null>(null);
  const q = useQuery({
    queryKey: ['structures'], retry: false,
    queryFn: () => api.get<Dashboard>('/structures'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['structures'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Structure capacity record maintained' } });
  const saveStructure = useMutation({
    mutationFn: () => post('/structures', {
      site_id: form.site_id, code: form.code || undefined, type: form.type || 'tower',
      height_m: form.height_m ? Number(form.height_m) : undefined,
      design_wind: form.design_wind || '', design_standard_note: form.design_standard_note || '',
      max_load_units: Number(form.max_load_units || 0),
      inspected_at: form.inspected_at || undefined,
    }), onSettled: invalidate,
  });
  const saveAssessment = useMutation({
    mutationFn: () => post('/structures/assessments', {
      structure_id: form.structure_id, utilisation_pct: Number(form.utilisation_pct),
      engineer: form.engineer || '', file_ref: form.file_ref || undefined,
      valid_until: form.valid_until || undefined,
    }), onSettled: invalidate,
  });
  const checkCapacity = useMutation({
    mutationFn: () => api.post<Record<string, unknown>>(
      `/structures/${form.structure_id}/check`, {
        body: {
          height_m: Number(form.height_m || 0), wind_area_m2: Number(form.wind_area_m2 || 0),
          weight_kg: Number(form.weight_kg || 0),
          reason: 'Capacity check before adding load',
        },
      }),
    onSuccess: (r) => setCheck(r), onSettled: invalidate,
  });
  const addLoad = useMutation({
    mutationFn: () => post('/structures/loads', {
      structure_id: form.structure_id, tenant_name: form.tenant_name || undefined,
      height_m: Number(form.height_m || 0), wind_area_m2: Number(form.wind_area_m2 || 0),
      weight_kg: Number(form.weight_kg || 0), state: 'proposed',
    }), onSettled: invalidate,
  });
  const inspections = useMutation({
    mutationFn: () => post('/structures/inspection-run', {}), onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat20-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="feat20-structures">
      <h3 className="font-semibold">{t('feat20.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat20.kpi_line', {
          total: d.kpi.structures, over: d.kpi.structures_over_limit,
          overdue: d.kpi.inspections_overdue, analysis: d.kpi.new_analysis_required,
        })}
      </p>
      {d.structures.map((st, i) => (
        <div key={String(st.id ?? i)} className="space-y-1 text-sm">
          <p>
            {String(st.code)} · {String(st.site_code)} · {String(st.type)}
            {' · '}{String(st.height_m ?? '—')}m · {t('feat20.load')} {String(st.current_load_units)}
            /{String(st.max_load_units)}
            {st.inspection_overdue ? ` · ${t('feat20.inspection_overdue')}` : ''}
          </p>
          <p data-testid="feat20-height-diagram">
            {(st.height_bands ?? []).map((b, j) => (
              <span key={j} className="chip ms-1">
                {String(b.from_m)}–{String(b.to_m)}m {b.free ? t('feat20.free') : t('feat20.occupied')}
              </span>
            ))}
          </p>
          <ul className="ms-4">
            {(st.loads ?? []).map((l, j) => (
              <li key={String(l.id ?? j)}>
                {String(l.tenant_name ?? l.asset_id ?? '')} · {String(l.height_m)}m
                {' · '}{String(l.wind_area_m2)}m² · {String(l.weight_kg)}kg · {String(l.state)}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {field('site_id', t('feat20.site_id'))}
        {field('code', t('feat20.code'))}
        {field('type', t('feat20.type'))}
        {field('height_m', t('feat20.height'))}
        {field('max_load_units', t('feat20.max_load'))}
        {field('inspected_at', t('feat20.inspected_at'))}
        <button type="button" className="btn" onClick={() => saveStructure.mutate()}>
          {t('feat20.save_structure')}
        </button>
        <button type="button" className="btn" onClick={() => inspections.mutate()}>
          {t('feat20.inspection_run')}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field('structure_id', t('feat20.structure_id'))}
        {field('utilisation_pct', t('feat20.utilisation'))}
        {field('engineer', t('feat20.engineer'))}
        {field('valid_until', t('feat20.valid_until'))}
        <button type="button" className="btn" onClick={() => saveAssessment.mutate()}>
          {t('feat20.save_assessment')}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field('tenant_name', t('feat20.tenant'))}
        {field('wind_area_m2', t('feat20.wind_area'))}
        {field('weight_kg', t('feat20.weight'))}
        <button type="button" className="btn" onClick={() => checkCapacity.mutate()}>
          {t('feat20.check')}
        </button>
        <button type="button" className="btn" onClick={() => addLoad.mutate()}>
          {t('feat20.add_load')}
        </button>
        {check && (
          <span data-testid="feat20-check-result">
            {check.allowed ? t('feat20.allowed') : t('feat20.blocked')}
            {' · '}{String(check.projected_utilisation_pct)}% · {String(check.reason)}
          </span>
        )}
      </div>
      <ul className="space-y-1 text-sm">
        {d.jobs.map((j, i) => (
          <li key={String(j.id ?? i)}>{String(j.kind)} · {String(j.state)} · {String(j.title)}</li>
        ))}
      </ul>
    </section>
  );
}
