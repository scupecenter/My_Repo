import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';

type Row = Record<string, unknown>;
interface State {
  gate_key: string;
  required_keys: string[];
  evidence: Row[];
  missing_keys: string[];
}

/**
 * DOM-07 gate evidence per key on the site page: the Open gates link,
 * required keys with the exact missing keys named, and a form that sends
 * the evidence key with the document, so one document can never satisfy
 * the wrong key.
 */
export function GateEvidencePanel({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [gateKey, setGateKey] = useState('');
  const [evidenceKey, setEvidenceKey] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [reason, setReason] = useState('');
  const q = useQuery({
    queryKey: ['gate-evidence', gateKey, siteId], retry: false,
    enabled: gateKey.trim().length > 0,
    queryFn: () => api.get<State>(
      `/pmo/stage-gates/evidence?gate_key=${encodeURIComponent(gateKey)}`
      + `&subject_id=${encodeURIComponent(siteId)}`),
  });
  const save = useMutation({
    mutationFn: () => api.post('/pmo/stage-gates/evidence', {
      body: {
        gate_code: gateKey, subject_kind: 'site', subject_id: siteId,
        evidence_key: evidenceKey, document_file_id: documentId, reason,
      },
    }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['gate-evidence'] });
    },
  });
  return (
    <section className="card mt-3 space-y-3 p-4" data-testid="dom07-gate-evidence">
      <h3 className="font-semibold">{t('dom07.title')}</h3>
      <Link className="font-semibold text-accent" to="/pmo/gates"
        data-testid="dom07-open-gates">{t('dom07.open_gates')}</Link>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          {t('dom07.gate_key')}
          <input className="input mt-1 w-full" data-testid="dom07-gate"
            value={gateKey} onChange={(e) => setGateKey(e.target.value)} />
        </label>
        <label className="block text-sm">
          {t('dom07.evidence_key')}
          <select className="input mt-1 w-full" data-testid="dom07-key"
            value={evidenceKey} onChange={(e) => setEvidenceKey(e.target.value)}>
            <option value="" />
            {(q.data?.required_keys ?? []).map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          {t('dom07.document_id')}
          <input className="input mt-1 w-full" data-testid="dom07-document"
            value={documentId} onChange={(e) => setDocumentId(e.target.value)} />
        </label>
        <label className="block text-sm">
          {t('dom07.reason')}
          <input className="input mt-1 w-full" data-testid="dom07-reason"
            value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      {q.data && (
        <p className="text-sm" data-testid="dom07-missing">
          {q.data.missing_keys.length === 0
            ? t('dom07.complete')
            : t('dom07.missing', { keys: q.data.missing_keys.join(', ') })}
        </p>
      )}
      <ul className="space-y-1 text-sm" data-testid="dom07-evidence-list">
        {(q.data?.evidence ?? []).map((r) => (
          <li key={String(r.id)}>
            {String(r.evidence_key ?? '—')} · {String(r.document_file_id ?? '—')}
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-accent" data-testid="dom07-save"
        disabled={!gateKey.trim() || !evidenceKey || !documentId.trim()
          || reason.trim().length < 3 || save.isPending}
        onClick={() => save.mutate()}>{t('dom07.save')}</button>
    </section>
  );
}
