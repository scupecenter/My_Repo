import { Send, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type UserInvitation, useInvitationAction, useInvitationDomains, useInvitations, useSetInvitationDomains, useTestInvitationDomain } from '@/api/invitations';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';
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
/** Card 17: allowed invitation domains from the screen. Empty = every domain. Saving needs a reason
 * and a step-up (FormDialog); the test box checks one address against the saved list. */
function DomainsSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useInvitationDomains();
  const save = useSetInvitationDomains();
  const test = useTestInvitationDomain();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [probe, setProbe] = useState('');
  if (!q.data) return null;
  const s = q.data;
  const text = draft ?? s.domains.join(', ');
  const domains = text.split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  const bad = domains.some((d) => !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) || domains.length > 50;
  const dirty = draft !== null && domains.join(',') !== s.domains.join(',');
  return (
    <section className="card mb-3 space-y-2 p-4" data-testid="invitation-domains">
      {/* dirty-only: saving needs the reason + step-up FormDialog below, never the guard bar */}
      <UnsavedGuard scope="settings" dirty={dirty} label={t('invite.domains_title')} />
      <div>
        <h3 className="font-semibold">{t('invite.domains_title')}</h3>
        <p className="text-sm text-mute">{t('invite.domains_note')}</p>
        <p className="text-sm" data-testid="invitation-domains-enabled">{s.enabled ? t('invite.domains_enabled') : t('invite.domains_disabled')}</p>
      </div>
      <label className="block text-sm">
        <span className="font-medium">{t('invite.domains_label')}</span>
        <input className="input mt-1 w-full" dir="ltr" data-testid="invitation-domains-input" disabled={!s.can_edit}
          placeholder="example.com, partner.example.org" value={text} onChange={(e) => setDraft(e.target.value)} />
      </label>
      {bad && <p role="alert" className="text-xs text-danger" data-testid="invitation-domains-invalid">{t('invite.domains_invalid')}</p>}
      {!s.can_edit && <p className="text-xs text-mute">{t('invite.domains_readonly')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-accent" data-testid="invitation-domains-save" disabled={!s.can_edit || !dirty || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="invitation-domains-clear" disabled={!s.can_edit || s.domains.length === 0} onClick={() => setDraft('')}>{t('invite.domains_clear')}</button>
        <input className="input max-w-64" dir="ltr" data-testid="invitation-domains-probe" aria-label={t('invite.domains_test_label')}
          placeholder="name@example.com" value={probe} onChange={(e) => setProbe(e.target.value)} />
        <button type="button" className="btn" data-testid="invitation-domains-test" disabled={!probe.includes('@') || test.isPending}
          onClick={() => test.mutate({ email: probe.trim().toLowerCase() })}>{t('invite.domains_test')}</button>
        {test.data && <span className="text-sm" data-testid="invitation-domains-test-result">{test.data.allowed ? t('invite.domains_allowed') : t('invite.domains_refused')}</span>}
        {test.isError && <span role="alert" className="text-sm text-danger">{errText(test.error, t)}</span>}
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="invitation-domains-dialog" title={t('invite.domains_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ domains, reason, version: s.version }, { onSuccess: () => { toast(t('settings.audited')); setDraft(null); setOpen(false); } })} />
      )}
    </section>
  );
}

export function InvitationsTab() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [f, setF] = useState({ q: '', status: '' });
  const [act, setAct] = useState<{ kind: 'resend' | 'revoke'; inv: UserInvitation } | null>(null);
  const q = useInvitations(f);
  const items = q.data?.items ?? [];
  return (
    <div data-testid="invitations-tab">
      <DomainsSection />
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input max-w-64" data-testid="invitations-search" aria-label={t('users.search')} placeholder={t('users.search')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <Select className="input w-auto" data-testid="invitations-filter-status" aria-label={t('users.status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">{t('users.all_statuses')}</option>
          {['pending', 'accepted', 'revoked', 'expired'].map((s) => <option key={s} value={s}>{t(`invite.status.${s}`)}</option>)}
        </Select>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('users.title')}</caption>
          <thead className="border-b border-line bg-card2 text-mute"><tr>
            <th className="p-2 text-start">{t('users.name')}</th><th className="p-2 text-start">{t('users.email')}</th><th className="p-2 text-start">{t('invite.roles')}</th>
            <th className="p-2 text-start">{t('users.status')}</th><th className="p-2 text-start">{t('invite.expires')}</th><th className="p-2 text-start">{t('invite.invited_by')}</th><th className="p-2" />
          </tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b border-line" data-testid={`invitation-row-${i.email}`}>
                <td className="p-2">{i.display_name}{i.elevated && <span className="chip ms-1 bg-lateBg text-lateInk">{t('invite.elevated')}</span>}</td>
                <td className="p-2 text-mute" dir="ltr">{i.email}</td>
                <td className="p-2 text-mute">{i.assignments.map((a) => (ar && a.role?.name_ar) || a.role?.name_en).filter(Boolean).join(', ') || '-'}</td>
                <td className="p-2"><span className={`chip ${TONE[i.status]}`} data-testid={`invitation-status-${i.email}`}>{t(`invite.status.${i.status}`)}</span></td>
                <td className="mono p-2 text-xs">{fmtDateTime(i.expires_at, i18n.language)}</td>
                <td className="p-2">{i.invited_by.name}</td>
                <td className="p-2 text-end"><span className="inline-flex gap-1">
                  {(i.status === 'pending' || i.status === 'expired') && <button type="button" className="btn" data-testid={`invitation-resend-${i.email}`} onClick={() => setAct({ kind: 'resend', inv: i })}><Send size={14} />{t('invite.resend')}</button>}
                  {i.status === 'pending' && <button type="button" className="btn" data-testid={`invitation-revoke-${i.email}`} onClick={() => setAct({ kind: 'revoke', inv: i })}><X size={14} />{t('invite.revoke')}</button>}
                </span></td>
              </tr>
            ))}
            {q.isSuccess && !items.length && <tr><td colSpan={7} className="p-6 text-center text-mute" data-testid="invitations-empty">{t('invite.empty')}</td></tr>}
          </tbody>
        </table>
      </div>
      {act && <ActDialog act={act} onClose={() => setAct(null)} />}
    </div>
  );
}
