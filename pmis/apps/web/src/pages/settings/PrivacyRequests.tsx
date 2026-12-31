import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useToast } from '@/components/Toast';

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v));

/** Settings > Privacy: personal-data requests (CORE-08). Create, approve
 * (second person), execute erase / access export; state and error come
 * from the doors, nothing is marked done in the browser. */
export function PrivacyRequestsPage() {
  const { t } = useTranslation(); const toast = useToast();
  const [items, setItems] = useState<Row[]>([]);
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState('erase');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await api.get<{ items?: Row[] }>('/settings/privacy/requests');
    setItems(r.items ?? []);
  }, []);
  useEffect(() => { void load().catch((e: unknown) => setError(e instanceof Error ? e.message : 'load failed')); }, [load]);
  const act = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); await load(); toast(t('privacy.done')); }
    catch (e) { setError(e instanceof Error ? e.message : 'failed'); }
  };
  const transition = (id: string, state: string) =>
    act(() => api.post(`/settings/privacy/requests/${id}/transition`, { body: { state, reason: reason.trim() } }));
  return <section className="card space-y-3 p-4" data-testid="page-privacy-requests">
    <h2 className="font-bold">{t('privacy.title')}</h2>
    <p className="text-sm text-mute">{t('privacy.note')}</p>
    {error && <p className="text-sm text-danger" data-testid="privacy-error">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="privacy-email" value={email} onChange={(e) => setEmail(e.target.value)}
        placeholder={t('privacy.subject_email')} aria-label={t('privacy.subject_email')} />
      <select className="input" data-testid="privacy-kind" value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('privacy.kind')}>
        <option value="erase">{t('privacy.erase')}</option>
        <option value="access">{t('privacy.access')}</option>
        <option value="correct">{t('privacy.correct')}</option>
        <option value="restrict">{t('privacy.restrict')}</option>
      </select>
      <input className="input flex-1" data-testid="privacy-reason" value={reason} onChange={(e) => setReason(e.target.value)}
        placeholder={t('privacy.reason')} aria-label={t('privacy.reason')} />
      <button type="button" className="btn btn-accent" data-testid="privacy-create"
        disabled={reason.trim().length < 3 || !email.trim()}
        onClick={() => void act(() => api.post('/settings/privacy/requests', { body: { subject_email: email.trim(), kind, reason: reason.trim() } }))}>
        {t('privacy.create')}</button>
    </div>
    <ul className="space-y-2">{items.map((r) => <li key={s(r.id)} className="flex flex-wrap items-center gap-2 rounded border border-line p-2" data-testid={`privacy-req-${s(r.id)}`}>
      <span className="font-semibold">{s(r.kind)}</span>
      <span>{s(r.subject_email)}</span>
      <span className="text-sm text-mute">{s(r.state)}{r.error ? ` — ${s(r.error)}` : ''}</span>
      {r.state === 'open' && <button type="button" className="btn" disabled={reason.trim().length < 3}
        onClick={() => void transition(s(r.id), 'approved')}>{t('privacy.approve')}</button>}
      {(r.state === 'approved' || r.state === 'running') && <button type="button" className="btn btn-accent" disabled={reason.trim().length < 3}
        onClick={() => void transition(s(r.id), 'done')}>{t('privacy.execute')}</button>}
      {(r.state === 'open' || r.state === 'approved') && <button type="button" className="btn" disabled={reason.trim().length < 3}
        onClick={() => void transition(s(r.id), 'rejected')}>{t('privacy.reject')}</button>}
    </li>)}</ul>
  </section>;
}
