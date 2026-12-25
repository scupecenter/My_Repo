import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  decideHandoverItem, finalizeHandoverBatch, saveHandoverReadiness,
  useHandoverBatch, useHandoverBatches, useOmHandoverView,
  type HandoverItem, type ItemDecision,
} from '@/api/omHandover';

/**
 * /om/handover (999722, O&M PR3): PAC/DLP/FAC batch handover per site + discipline.
 * CW and TE batches are independent; every item is decided on its own
 * (ACCEPT / ACCEPT_WITH_SNAGS / REJECT, reason mandatory), custody moves for accepted
 * items only at finalize, and dossier/readiness/Go-No-Go/hypercare state is shown
 * from the same doors. Off by default in Settings (`om.handover`).
 */
export function OmHandover() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const view = useOmHandoverView();
  const batches = useHandoverBatches();
  const [selected, setSelected] = useState<string | null>(null);
  const detail = useHandoverBatch(selected);
  const [reason, setReason] = useState('');
  const [snags, setSnags] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['om-handover'] }); };
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); refresh(); } catch (e) {
      setError(e instanceof Error ? e.message : t('om_handover.failed'));
    }
  };
  const decide = (item: HandoverItem, decision: ItemDecision) =>
    act(() => decideHandoverItem(item.id, decision, reason,
      decision === 'ACCEPT_WITH_SNAGS' ? snags.split(',').map((s) => s.trim()).filter(Boolean) : []));

  if (view.data && !view.data.enabled) {
    return (
      <div className="card mx-auto mt-10 w-[min(560px,94vw)] space-y-2 p-5" data-testid="om-handover-off">
        <h1 className="text-lg font-bold">{t('om_handover.title')}</h1>
        <p className="text-sm text-mute">{t('om_handover.off')}</p>
      </div>
    );
  }

  const b = detail.data;
  return (
    <div className="space-y-4 p-4" data-testid="om-handover">
      <h1 className="text-lg font-bold">{t('om_handover.title')}</h1>
      <p className="text-sm text-mute">{t('om_handover.note')}</p>
      {error && <p className="text-sm" role="alert">{error}</p>}
      <div className="grid gap-4 md:grid-cols-[320px_1fr]">
        <div className="card space-y-2 p-4">
          <h2 className="font-bold">{t('om_handover.batches')}</h2>
          {(batches.data?.items ?? []).map((x) => (
            <button key={x.id} type="button" className="block w-full text-start"
              onClick={() => setSelected(x.id)}>
              {x.code} · {x.trigger_type} · {x.scope} · {x.status}
              {x.outcome ? ` · ${x.outcome}` : ''}
              {x.verification_status === 'LEGACY_UNVERIFIED' ? ' · LEGACY_UNVERIFIED' : ''}
            </button>
          ))}
          {batches.data && batches.data.items.length === 0 && (
            <p className="text-sm text-mute">{t('om_handover.empty')}</p>
          )}
        </div>
        {b && (
          <div className="card space-y-3 p-4">
            <h2 className="font-bold">{b.code} — {b.title}</h2>
            <p className="text-sm">
              {b.trigger_type} · {b.scope} · {b.status}
              {b.pac_date ? ` · PAC ${b.pac_date}` : ''}
              {b.dlp_end ? ` · DLP → ${b.dlp_end}` : ''}
              {b.fac_date ? ` · FAC ${b.fac_date}` : ''}
            </p>
            <p className="text-sm text-mute">
              {t('om_handover.contract_owner')}: {b.contract_owner} ·{' '}
              {t('om_handover.operational_custodian')}: {b.operational_custodian} ·{' '}
              {b.counts.accept + b.counts.accept_with_snags}/{b.counts.total} ·{' '}
              {t('om_handover.rejected')}: {b.counts.reject} ·{' '}
              {t('om_handover.transferred')}: {b.counts.transferred}
            </p>
            <label className="block text-sm">
              {t('om_handover.reason')}
              <input className="input w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t('om_handover.snag_refs')}
              <input className="input w-full" value={snags} onChange={(e) => setSnags(e.target.value)} />
            </label>
            <table className="w-full text-sm">
              <thead><tr>
                <th className="text-start">{t('om_handover.item')}</th>
                <th className="text-start">{t('om_handover.decision')}</th>
                <th className="text-start">{t('om_handover.custody')}</th>
                <th />
              </tr></thead>
              <tbody>
                {(b.items ?? []).map((i) => (
                  <tr key={i.id}>
                    <td>{i.entity_ref} — {i.name} ({i.scope})</td>
                    <td>{i.decision}{i.decision_reason ? `: ${i.decision_reason}` : ''}</td>
                    <td>{i.custody_status}</td>
                    <td className="space-x-1">
                      {b.status === 'OPEN' && (['ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT'] as ItemDecision[]).map((d) => (
                        <button key={d} type="button" disabled={reason.trim().length < 3}
                          onClick={() => void decide(i, d)}>{d}</button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="space-y-1 text-sm">
              <p>{t('om_handover.dossiers')}: {(b.dossiers ?? []).map((d) =>
                `v${d.version} ${d.dossier_hash.slice(0, 12)}…${d.signed_by ? ` (${d.signed_by})` : ''}`).join(', ') || '—'}</p>
              <p>{t('om_handover.readiness')}: {(b.readiness ?? []).map((r) =>
                `${r.kind} ${r.status}${r.decision ? ` ${r.decision}` : ''}${r.score_pct != null ? ` ${r.score_pct}%` : ''}`).join(', ') || '—'}</p>
              <p>{t('om_handover.custody')}: {(b.custody_transfers ?? []).map((c) =>
                `${c.custody_kind} ${c.entity_ref}: ${c.from_holder} → ${c.to_holder}`).join(', ') || '—'}</p>
            </div>
            {b.status === 'OPEN' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={reason.trim().length < 3}
                  onClick={() => void act(() => saveHandoverReadiness(b.id, { kind: 'GO_NO_GO', decision: 'GO', reason }))}>
                  GO
                </button>
                <button type="button" disabled={reason.trim().length < 3}
                  onClick={() => void act(() => saveHandoverReadiness(b.id, { kind: 'GO_NO_GO', decision: 'NO_GO', reason }))}>
                  NO_GO
                </button>
                <button type="button" disabled={reason.trim().length < 3}
                  onClick={() => void act(() => finalizeHandoverBatch(b.id, reason))}>
                  {t('om_handover.finalize')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
