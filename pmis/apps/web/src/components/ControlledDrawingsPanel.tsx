import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  drawings: Array<Record<string, unknown>>;
  transmittals: Array<Record<string, unknown> & {
    items?: Array<Record<string, unknown>>; receipts?: Array<Record<string, unknown>>;
  }>;
  kpi: Record<string, number>;
}

/** FEAT-17: drawing register (latest approved only), transmittals,
 *  superseded banner and QR revision check. */
export function ControlledDrawingsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ['controlledDrawings'], retry: false,
    queryFn: () => api.get<Dashboard>('/documents/register'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['controlledDrawings'] });
  const post = (path: string, body: Record<string, unknown>) =>
    api.post(path, { body: { ...body, reason: 'Controlled drawing revision maintained' } });
  const revise = useMutation({
    mutationFn: () => post(`/documents/${form.file_id}/revise`, {
      revision_code: form.revision_code, suitability_code: form.suitability_code || 'WIP',
      discipline: form.discipline || undefined,
      originator_party_id: form.originator_party_id || undefined,
    }), onSettled: invalidate,
  });
  const issue = useMutation({
    mutationFn: () => post(`/documents/${form.file_id}/issue`, {
      revision_code: form.revision_code,
      suitability_code: form.suitability_code || 'FOR_CONSTRUCTION',
    }), onSettled: invalidate,
  });
  const send = useMutation({
    mutationFn: () => post('/transmittals', {
      code: form.transmittal_code || undefined, title: form.title || '',
      purpose: form.suitability_code || 'FOR_CONSTRUCTION',
      items: [{ file_id: form.file_id, revision_code: form.revision_code }],
      parties: [{ party_id: form.party_id, party_name: form.party_name || undefined }],
    }), onSettled: invalidate,
  });
  const acknowledge = useMutation({
    mutationFn: (id: string) => post(`/transmittals/${id}/acknowledge`, {
      party_id: form.party_id, answer: 'acknowledged',
    }), onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat17-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="feat17-controlled-drawings">
      <h3 className="font-semibold">{t('feat17.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat17.kpi_line', {
          overdue: d.kpi.overdue_answers, superseded: d.kpi.works_on_superseded,
          rfis: d.kpi.open_rfis,
        })}
      </p>
      <ul className="space-y-1 text-sm">
        {d.drawings.slice(0, 100).map((f, i) => (
          <li key={String(f.file_id ?? i)}>
            {f.superseded ? <span className="chip">{t('feat17.superseded')}</span> : null}{' '}
            {String(f.original_name)} · {t('feat17.revision')} {String(f.revision_code ?? '—')}
            {' · '}{String(f.suitability_code ?? '—')} · {String(f.discipline ?? '—')}
            {' · '}{t('feat17.qr')} {String(f.qr_check)}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {field('file_id', t('feat17.file_id'))}
        {field('revision_code', t('feat17.revision'))}
        {field('suitability_code', t('feat17.suitability'))}
        {field('discipline', t('feat17.discipline'))}
        {field('originator_party_id', t('feat17.originator'))}
        <button type="button" className="btn" onClick={() => revise.mutate()}>{t('feat17.revise')}</button>
        <button type="button" className="btn" onClick={() => issue.mutate()}>{t('feat17.issue')}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field('transmittal_code', t('feat17.transmittal_code'))}
        {field('party_id', t('feat17.party_id'))}
        {field('party_name', t('feat17.party_name'))}
        <button type="button" className="btn" onClick={() => send.mutate()}>{t('feat17.send')}</button>
      </div>
      <ul className="space-y-2 text-sm">
        {d.transmittals.map((tr) => (
          <li key={String(tr.id)}>
            {String(tr.code)} · {String(tr.state)} · {String(tr.purpose)}
            {tr.overdue ? ` · ${t('feat17.overdue')}` : ''}
            <button type="button" className="btn ms-2"
              onClick={() => acknowledge.mutate(String(tr.id))}>
              {t('feat17.acknowledge')}
            </button>
            <ul className="ms-4">
              {(tr.receipts ?? []).map((r, i) => (
                <li key={String(r.id ?? i)}>
                  {String(r.party_name ?? r.party_id)} · {String(r.answer)}
                  {r.received_at ? ` · ${String(r.received_at)}` : ''}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
