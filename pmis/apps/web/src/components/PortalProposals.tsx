import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAdminProposals, useDecideProposal } from '@/api/portal';
import { errText } from './FormDialog';

/** DOM-33: contractor date proposals decided inside Approvals - accept, or
 *  reject with a reason; the forecast effect is shown before deciding.
 *  Proposals older than the SLA are flagged as a reminder. */
export function PortalProposals() {
  const { t } = useTranslation();
  const q = useAdminProposals();
  const decide = useDecideProposal();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const items = q.data ?? [];
  if (q.isError || items.length === 0) return null;
  const act = (id: string, approve: boolean) => {
    if (!approve && (notes[id] ?? '').trim().length < 3) { setMsg(t('approvals.portal_reject_reason')); return; }
    decide.mutate({ id, approve, note: (notes[id] ?? '').trim() || undefined },
      { onSuccess: () => setMsg(t('approvals.portal_decided')),
        onError: (e) => setMsg(errText(e, t)) });
  };
  return (
    <section className="card mb-4 space-y-2 p-3" data-testid="portal-proposals">
      <h2 className="font-bold">{t('approvals.portal_title')}</h2>
      {items.map((p) => {
        const ageH = Math.floor((Date.now() - new Date(p.created_at).getTime()) / 3600000);
        return (
          <div key={p.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`portal-proposal-${p.id}`}>
            <span className="font-semibold">{p.party_name ?? p.task_code ?? p.task_id.slice(0, 8)}</span>
            <span>{t('approvals.portal_forecast', { from: p.baseline_date ?? '-', to: p.forecast_date ?? p.actual_date ?? '-' })}</span>
            {p.note && <span className="text-mute">{p.note}</span>}
            {ageH >= 48 && <span className="chip bg-lateBg text-lateInk" data-testid={`portal-proposal-sla-${p.id}`}>
              {t('approvals.portal_sla', { hours: ageH })}</span>}
            <input className="input min-w-44 flex-1" data-testid={`portal-proposal-note-${p.id}`}
              placeholder={t('approvals.portal_note')} value={notes[p.id] ?? ''}
              onChange={(e) => setNotes((n) => ({ ...n, [p.id]: e.target.value }))} />
            <button type="button" className="btn btn-accent" data-testid={`portal-proposal-accept-${p.id}`}
              disabled={decide.isPending} onClick={() => act(p.id, true)}>{t('approvals.portal_accept')}</button>
            <button type="button" className="btn" data-testid={`portal-proposal-reject-${p.id}`}
              disabled={decide.isPending} onClick={() => act(p.id, false)}>{t('approvals.portal_reject')}</button>
          </div>);
      })}
      {msg && <p role="status" className="text-sm" data-testid="portal-proposals-msg">{msg}</p>}
    </section>
  );
}
