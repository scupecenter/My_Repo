import { Eye, PenLine, Stamp, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLifecycleSignoff, useRevokeSignoff, useSignDocument, useSignoffList, useSignoffSwitch, useTrustEvidence, verifySignoff, viewSignoffCopy, type SignoffDocKind, type SignoffListItem, type SignoffVerification } from '@/api/signoff';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

/**
 * ENG-15 (migration 1453, contract 0.15.1453): the sign-off block of one document. One shared panel for Site documents, Library forms,
 * the Archive and register documents. Shown only while the Settings switch is on; the database decides every right (the panel only
 * hides what the answer already refuses). Level 1 signs first, level 2 another person; a revoke needs a reason; signing needs a step-up
 * (the API client asks for the password). A photo is refused by the server (422 `not_supported`).
 */
export function SignoffPanel({ kind, docRef, testid }: { kind: SignoffDocKind; docRef: string; testid: string }) {
  return <SignoffPanelInner kind={kind} docRef={docRef} testid={testid} />;
}

/** The stamp button of a document row: opens the panel (inline under the row, or through onOpen where the row layout owns the panel). The panel fetches only while open. Nothing shows while the switch is off. */
export function SignoffToggle({ kind, docRef, testid, panelClass, onOpen }: { kind: SignoffDocKind; docRef: string; testid: string; panelClass?: string; onOpen?: (v: { kind: SignoffDocKind; docRef: string } | null) => void }) {
  const { t } = useTranslation();
  const sw = useSignoffSwitch();
  const [open, setOpen] = useState(false);
  if (sw.data?.enabled !== true) return null;
  const label = t('signoff.title');
  const flip = () => { const v = !open; setOpen(v); onOpen?.(v ? { kind, docRef } : null); };
  return (
    <>
      <Tip text={label}>
        <button type="button" className="btn px-1 py-0.5 text-xs" aria-label={label} aria-expanded={open} data-testid={testid} onClick={flip}><Stamp size={12} /></button>
      </Tip>
      {open && !onOpen && <div className={panelClass ?? 'w-full'}><SignoffPanel kind={kind} docRef={docRef} testid={`${testid}-panel`} /></div>}
    </>
  );
}

function SignoffPanelInner({ kind, docRef, testid }: { kind: SignoffDocKind; docRef: string; testid: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const sw = useSignoffSwitch();
  const on = sw.data?.enabled === true;
  const q = useSignoffList(kind, docRef, on);
  const sign = useSignDocument(kind, docRef);
  const revoke = useRevokeSignoff(kind, docRef);
  const lifecycle = useLifecycleSignoff(kind, docRef);
  const evidence = useTrustEvidence(kind, docRef, on);
  const [revokeTarget, setRevokeTarget] = useState<SignoffListItem | null>(null);
  const [lifecycleTarget, setLifecycleTarget] = useState<{ row: SignoffListItem; event: 'void' | 'expire' } | null>(null);
  const [verifications, setVerifications] = useState<Record<string, SignoffVerification>>({});
  const [err, setErr] = useState<string | null>(null);
  if (!on) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid={`${testid}-loading`} />;
  const d = q.data;
  if (!d.enabled) return null;
  const when = (iso: string) => fmtDateTime(iso, i18n.language);
  const signLabel = d.next_level ? t('signoff.sign_level', { level: d.next_level }) : '';
  return (
    <section className="card space-y-2 p-3" data-testid={testid}>
      <h3 className="flex items-center gap-2 text-sm font-bold"><Stamp size={14} />{t('signoff.title', { steps: d.steps })}</h3>
      {d.current === false && <p className="text-xs text-mute" data-testid={`${testid}-old`}>{t('signoff.old_version_note')}</p>}
      {d.signoffs.length === 0 && <p className="text-xs text-mute" data-testid={`${testid}-empty`}>{t('signoff.empty')}</p>}
      <ul className="space-y-1">
        {d.signoffs.map((r) => (
          <li key={r.id} className="flex items-center gap-2 text-xs" data-testid={`${testid}-row-${r.id}`}>
            {r.event === 'sign' ? (
              <>
                <span className={`chip ${r.revoked ? 'line-through opacity-60' : ''}`}>{t('signoff.level', { level: r.level })}</span>
                <span className={r.revoked ? 'line-through opacity-60' : ''}>{r.signer_name}{r.signer_employee_id ? ` (${r.signer_employee_id})` : ''}</span>
                <span className="text-mute">{when(r.created_at)}</span>
                {typeof r.assurance === 'number' && <span className="chip" data-testid={`${testid}-assurance-${r.id}`}>A{r.assurance}</span>}
                {r.state && r.state !== 'active' && <span className="chip">{r.state}</span>}
                {r.revoked && <span className="chip">{t('signoff.revoked_badge')}</span>}
                <Tip text={t('signoff.view_copy')}>
                  <button className="btn px-1" aria-label={t('signoff.view_copy')} data-testid={`${testid}-copy-${r.id}`}
                    onClick={() => void viewSignoffCopy(r.id).catch((e) => toast(errText(e, t)))}><Eye size={13} /></button>
                </Tip>
                {r.may_revoke && (
                  <Tip text={t('signoff.revoke')}>
                    <button className="btn px-1" aria-label={t('signoff.revoke')} data-testid={`${testid}-revoke-${r.id}`} onClick={() => { setErr(null); setRevokeTarget(r); }}><Undo2 size={13} /></button>
                  </Tip>
                )}
                <button className="btn px-1 text-xs" data-testid={`${testid}-verify-${r.id}`}
                  onClick={() => void verifySignoff(r.id).then((v) => setVerifications((m) => ({ ...m, [r.id]: v }))).catch((e) => toast(errText(e, t)))}>{t('signoff.verify')}</button>
                {!r.revoked && (
                  <>
                    <button className="btn px-1 text-xs" data-testid={`${testid}-void-${r.id}`} onClick={() => { setErr(null); setLifecycleTarget({ row: r, event: 'void' }); }}>{t('signoff.void')}</button>
                    {r.expires_at && new Date(r.expires_at) <= new Date() && (
                      <button className="btn px-1 text-xs" data-testid={`${testid}-expire-${r.id}`} onClick={() => { setErr(null); setLifecycleTarget({ row: r, event: 'expire' }); }}>{t('signoff.expire')}</button>
                    )}
                  </>
                )}
                {verifications[r.id] && (
                  <span className="chip" data-testid={`${testid}-verification-${r.id}`}>{t(verifications[r.id].valid ? 'signoff.verified_valid' : 'signoff.verified_invalid', { state: verifications[r.id].state, assurance: verifications[r.id].assurance })}</span>
                )}
              </>
            ) : (
              <>
                <span className="chip">{r.event === 'revoke' ? t('signoff.revoke_event', { level: r.level }) : r.event}</span>
                <span>{r.signer_name}</span>
                <span className="text-mute">{when(r.created_at)}{r.reason ? ` (${r.reason})` : ''}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      {d.next_level && (
        <button className="btn btn-accent" data-testid={`${testid}-sign`} disabled={sign.isPending}
          onClick={() => sign.mutate({ level: d.next_level as 1 | 2 }, { onSuccess: () => toast(t('signoff.signed')), onError: (e) => toast(errText(e, t)) })}>
          <PenLine size={13} />{signLabel}
        </button>
      )}
      {evidence.data && (
        <p className="text-xs text-mute" data-testid={`${testid}-evidence`}>{t('signoff.evidence_entries', { count: evidence.data.entries.length })}</p>
      )}
      {lifecycleTarget && (
        <FormDialog open onClose={() => setLifecycleTarget(null)} testid={`${testid}-lifecycle-dialog`} title={t('signoff.lifecycle_title')} busy={lifecycle.isPending} error={err}
          onSubmit={(reason) => lifecycle.mutate({ signoff_id: lifecycleTarget.row.id, event: lifecycleTarget.event, reason }, { onSuccess: () => setLifecycleTarget(null), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{t('signoff.lifecycle_note')}</p>
        </FormDialog>
      )}
      {revokeTarget && (
        <FormDialog open onClose={() => setRevokeTarget(null)} testid={`${testid}-revoke-dialog`} title={t('signoff.revoke_title')} busy={revoke.isPending} error={err}
          onSubmit={(reason) => revoke.mutate({ signoff_id: revokeTarget.id, reason }, { onSuccess: () => setRevokeTarget(null), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{t('signoff.revoke_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
