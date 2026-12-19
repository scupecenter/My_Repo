import { Send, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type UserInvitation, useInvitationAction, useInvitations } from '@/api/invitations';
import { errText, FormDialog } from '@/components/FormDialog';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

const TONE: Record<string, string> = { pending: 'bg-waitBg text-waitInk', accepted: 'bg-doneBg text-doneInk', revoked: 'bg-lockBg text-lockInk', expired: 'bg-lateBg text-lateInk' };

function ActDialog({ act, onClose }: { act: { kind: 'resend' | 'revoke'; inv: UserInvitation }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const m = useInvitationAction(act.kind);
  return (
    <FormDialog open onClose={onClose} testid="invitation-act-dialog" title={t(`invite.${act.kind}_title`, { email: act.inv.email })} submitLabel={t(`invite.${act.kind}`)} busy={m.isPending} error={m.isError ? errText(m.error, t) : null}
      onSubmit={(reason) => m.mutate({ id: act.inv.id, reason }, { onSuccess: () => { toast(t(`invite.done_${act.kind}`)); onClose(); } })}>
      {act.kind === 'resend' && <p className="rounded-md bg-card2 p-2 text-sm text-mute">{t('invite.resend_note')}</p>}
    </FormDialog>
  );
}

/** Users & Roles, "Invitations" tab: every invitation with its state; resend and revoke. The link itself is never shown (it exists only in the mail). */
export function InvitationsTab() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [f, setF] = useState({ q: '', status: '' });
  const [act, setAct] = useState<{ kind: 'resend' | 'revoke'; inv: UserInvitation } | null>(null);
  const q = useInvitations(f);
  const items = q.data?.items ?? [];
  const cols: StdCol<UserInvitation>[] = [
    { id: 'name', label: t('users.name'), w: 190, pinned: true, text: (i) => i.display_name, cell: (i) => <>{i.display_name}{i.elevated && <span className="chip ms-1 bg-lateBg text-lateInk">{t('invite.elevated')}</span>}</> },
    { id: 'email', label: t('users.email'), w: 210, text: (i) => i.email, cell: (i) => <span className="text-mute" dir="ltr">{i.email}</span> },
    { id: 'roles', label: t('invite.roles'), w: 200, text: (i) => i.assignments.map((a) => (ar && a.role?.name_ar) || a.role?.name_en).filter(Boolean).join(', '), cell: (i) => <span className="text-mute">{i.assignments.map((a) => (ar && a.role?.name_ar) || a.role?.name_en).filter(Boolean).join(', ') || '-'}</span> },
    { id: 'status', label: t('users.status'), w: 110, text: (i) => t(`invite.status.${i.status}`), cell: (i) => <span className={`chip ${TONE[i.status]}`} data-testid={`invitation-status-${i.email}`}>{t(`invite.status.${i.status}`)}</span> },
    { id: 'expires', label: t('invite.expires'), w: 150, text: (i) => fmtDateTime(i.expires_at, i18n.language), cell: (i) => <span className="mono text-xs">{fmtDateTime(i.expires_at, i18n.language)}</span> },
    { id: 'by', label: t('invite.invited_by'), w: 140, text: (i) => i.invited_by.name, cell: (i) => i.invited_by.name },
    { id: 'actions', label: '', w: 190, action: true, text: () => '', cell: (i) => <span className="inline-flex gap-1">
      {(i.status === 'pending' || i.status === 'expired') && <button className="btn" data-testid={`invitation-resend-${i.email}`} onClick={() => setAct({ kind: 'resend', inv: i })}><Send size={14} />{t('invite.resend')}</button>}
      {i.status === 'pending' && <button className="btn" data-testid={`invitation-revoke-${i.email}`} onClick={() => setAct({ kind: 'revoke', inv: i })}><X size={14} />{t('invite.revoke')}</button>}
    </span> },
  ];
  return (
    <div data-testid="invitations-tab">
      <StandardTable<UserInvitation> screen="invitations" export={false} testid="invitations" cols={cols} rows={items} rowId={(i) => i.id} rowTestId={(i) => `invitation-row-${i.email}`}
        query={f.q} onQuery={(v) => setF({ ...f, q: v })} searchTestId="invitations-search" empty={t('invite.empty')} exportName="invitations" noun="items"
        extra={<select className="input w-auto" data-testid="invitations-filter-status" aria-label={t('users.status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">{t('users.all_statuses')}</option>
          {['pending', 'accepted', 'revoked', 'expired'].map((s) => <option key={s} value={s}>{t(`invite.status.${s}`)}</option>)}
        </select>} />
      {act && <ActDialog act={act} onClose={() => setAct(null)} />}
    </div>
  );
}
