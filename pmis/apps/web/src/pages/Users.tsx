import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { Check, Eraser, Mail, RotateCcw, ShieldOff, Trash2, UserPlus, UserRoundPlus, UserX, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useRoles, useUsers } from '@/api/admin';
import { useMe } from '@/api/hooks';
import { useDeactivateUser, useDeletedUsers, useDeleteUser, usePurgeUser, useRestoreUser } from '@/api/settings';
import type { DeletedUser, User } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { AssignDialog } from '@/components/AssignDialog';
import { InvitationsTab } from '@/components/InvitationsTab';
import { InviteDialog } from '@/components/InviteDialog';
import { CreateUserDialog, LocalBadges, TwoFactorBadge } from '@/components/UserDialogs';
import { isAdmin } from '@/lib/perm';
import { canDecideChanges, USERS_VIEWS, type UsersView } from '@/components/PeopleAdmin';
import { OnlineNow } from '@/pages/OnlineNow';
import { Departments } from '@/pages/Departments';
import { IdBadge } from '@/components/PersonTag';
import { type EmailChangeRequestAdmin, type PhoneChangeRequestAdmin, useDecideEmailChange, useDecidePhoneChange, useEmailChangeRequests, usePhoneChangeRequests } from '@/api/profile';
import { fmtDateTime } from '@/lib/time';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { UnifiedFilter } from '@/components/UnifiedFilter';
import { decodeFilter, encodeFilter } from '@/api/views';

export const STATUS_TONE: Record<string, string> = { active: 'bg-doneBg text-doneInk', pending_assignment: 'bg-waitBg text-waitInk', suspended: 'bg-lateBg text-lateInk', disabled: 'bg-lockBg text-lockInk' };

export function MfaBadge({ user }: { user: Pick<User, 'mfa_exempt' | 'employee_id' | 'mfa_exempt_until'> }) {
  const { t } = useTranslation();
  if (!user.mfa_exempt) return null;
  return <span className="chip gap-1 bg-waitBg text-waitInk" data-testid={`mfa-badge-${user.employee_id}`} title={user.mfa_exempt_until ? t('mfa.until', { date: user.mfa_exempt_until.slice(0, 10) }) : t('mfa.until_revoked')}><ShieldOff size={12} />{t('mfa.badge')}</span>;
}

type Act = { kind: 'deactivate' | 'reactivate' | 'delete'; user: User } | { kind: 'restore'; deleted: DeletedUser } | { kind: 'purge'; deleted: DeletedUser };

function ActDialog({ act, onClose }: { act: Act; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const status = useDeactivateUser(), del = useDeleteUser(), restore = useRestoreUser(), purge = usePurgeUser();
  const [confirm, setConfirm] = useState('');
  const m = act.kind === 'delete' ? del : act.kind === 'restore' ? restore : act.kind === 'purge' ? purge : status;
  const done = (k: string) => ({ onSuccess: () => { toast(t(`users.done_${k}`)); onClose(); } });
  // Typed confirmation of a permanent delete (0.15.6): the employee ID or the e-mail of the account.
  const expected = act.kind === 'purge' ? (act.deleted.employee_id ?? act.deleted.email) : '';
  const matches = act.kind !== 'purge' || (confirm.trim() !== '' && (confirm.trim() === act.deleted.employee_id || confirm.trim().toLowerCase() === act.deleted.email?.toLowerCase()));
  return (
    <FormDialog open onClose={onClose} testid="user-act-dialog" title={t(`users.${act.kind}_title`, { name: 'deleted' in act ? act.deleted.display_name : act.user.display_name })} busy={m.isPending} error={m.isError ? errText(m.error, t) : null}
      submitLabel={t(`users.${act.kind}`)} disabled={!matches}
      onSubmit={(reason) => {
        if (act.kind === 'delete') del.mutate({ user: act.user, reason }, done('delete'));
        else if (act.kind === 'restore') restore.mutate({ user: act.deleted, reason }, done('restore'));
        else if (act.kind === 'purge') purge.mutate({ user: act.deleted, reason, confirm_text: confirm.trim() }, done('purge'));
        else status.mutate({ user: act.user, status: act.kind === 'deactivate' ? 'disabled' : 'active', reason }, done(act.kind));
      }}>
      {!('deleted' in act) && act.kind !== 'reactivate' && <p className="rounded-md bg-card2 p-2 text-sm text-mute" data-testid="user-act-note">{t('users.act_note')}</p>}
      {act.kind === 'purge' && (
        <div className="space-y-2">
          <p role="alert" className="rounded-md bg-lateBg p-2 text-sm text-lateInk" data-testid="user-purge-warning">{t('users.purge_warning')}</p>
          <label htmlFor="user-purge-confirm" className="text-sm font-semibold">{t('users.purge_confirm_label', { value: expected })}</label>
          <input id="user-purge-confirm" data-testid="user-purge-confirm" dir="ltr" autoComplete="off" className="input mono mt-1" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
      )}
    </FormDialog>
  );
}

function DeletedTab() {
  const { t } = useTranslation();
  const q = useDeletedUsers(true);
  const me = useMe(true);
  const [act, setAct] = useState<Act | null>(null);
  const items = q.data ?? [];
  const cols: StdCol<DeletedUser>[] = [
    { id: 'name', label: t('users.name'), w: 240, min: 120, cell: (d) => <span className="inline-flex items-baseline gap-1">{d.display_name}{d.employee_id && <IdBadge employeeId={d.employee_id} />}</span>, text: (d) => `${d.display_name} ${d.employee_id ?? ''}` },
    { id: 'reason', label: t('common.reason'), w: 260, min: 120, multi: true, cell: (d) => <span className="text-mute">{d.delete_reason}</span>, text: (d) => d.delete_reason ?? '' },
    { id: 'by', label: t('users.deleted_by'), w: 180, min: 100, cell: (d) => d.deleted_by?.display_name, text: (d) => d.deleted_by?.display_name ?? '' },
    { id: 'at', label: t('users.deleted_at'), w: 130, min: 90, cell: (d) => <span className="mono text-xs">{d.deleted_at?.slice(0, 10)}</span>, text: (d) => d.deleted_at?.slice(0, 10) ?? '' },
    { id: 'actions', label: '', w: 320, min: 160, multi: true, action: true, text: () => '', cell: (d) => (
      <span>
        <button className="btn" data-testid={`user-restore-${d.employee_id}`} disabled={d.can_restore === false} title={d.restore_blocked_reason ? t(`users.restore_blocked_${d.restore_blocked_reason}`, { defaultValue: d.restore_blocked_reason }) : undefined} onClick={() => setAct({ kind: 'restore', deleted: d })}><RotateCcw size={14} />{t('users.restore')}</button>
        {isAdmin(me.data) && <button className="btn ms-2 text-lateInk" data-testid={`user-purge-${d.employee_id}`} onClick={() => setAct({ kind: 'purge', deleted: d })}><Eraser size={14} />{t('users.purge')}</button>}
        {d.can_restore === false && <div className="mt-1 text-xs text-lateInk" data-testid={`restore-blocked-${d.employee_id}`}>{t(`users.restore_blocked_${d.restore_blocked_reason}`, { defaultValue: d.restore_blocked_reason ?? '' })}</div>}
      </span>) },
  ];
  return (
    <div data-testid="users-deleted">
      <StandardTable<DeletedUser> screen="users-deleted" testid="deleted" noun="items" cols={cols} rows={items} rowId={(d) => d.id} rowTestId={(d) => `deleted-row-${d.employee_id}`}
        loading={q.isLoading} empty={t('users.deleted_empty')} exportName="deleted-users" />
      {act && <ActDialog act={act} onClose={() => setAct(null)} />}
    </div>
  );
}

/** Contract 0.9.2: email change requests waiting for an admin (System Admin, or a delegate holding users.edit for all regions). */
function EmailChangesTab() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useEmailChangeRequests(true);
  const decide = useDecideEmailChange();
  const [act, setAct] = useState<{ r: EmailChangeRequestAdmin; decision: 'approve' | 'reject' } | null>(null);
  const [check, setCheck] = useState('');
  const items = q.data?.items ?? [];
  if (q.isError) return <p className="card p-4 text-mute" data-testid="email-changes-forbidden">{errText(q.error, t)}</p>;
  // 0.12.6 (Q158): an unverified address is approved only with the documented identity check
  const needsCheck = !!act && act.decision === 'approve' && !act.r.verified_at;
  const cols: StdCol<EmailChangeRequestAdmin>[] = [
    { id: 'name', label: t('users.name'), w: 220, min: 120, cell: (r) => <span className="inline-flex items-baseline gap-1">{r.user.display_name}{r.user.employee_id && <IdBadge employeeId={r.user.employee_id} />}</span>, text: (r) => `${r.user.display_name} ${r.user.employee_id ?? ''}` },
    { id: 'old', label: t('emailChange.old'), w: 220, min: 100, cell: (r) => <span className="text-mute" dir="ltr">{r.old_email}</span>, text: (r) => r.old_email ?? '' },
    { id: 'new', label: t('emailChange.new'), w: 220, min: 100, cell: (r) => <span className="font-semibold" dir="ltr">{r.new_email}</span>, text: (r) => r.new_email ?? '' },
    { id: 'verified', label: t('emailChange.verified'), w: 120, min: 80, cell: (r) => <span className="text-xs" data-testid={`email-change-verified-${r.user.employee_id ?? r.user.id}`}>{r.verified_at ? t('emailChange.verified_yes') : t('emailChange.verified_no')}</span>, text: (r) => (r.verified_at ? t('emailChange.verified_yes') : t('emailChange.verified_no')) },
    { id: 'requested', label: t('emailChange.requested'), w: 160, min: 100, cell: (r) => <span className="text-xs">{fmtDateTime(r.requested_at, i18n.language)}</span>, text: (r) => fmtDateTime(r.requested_at, i18n.language) },
    { id: 'actions', label: '', w: 240, min: 160, multi: true, action: true, text: () => '', cell: (r) => (
      <span className="inline-flex gap-1">
        <button className="btn" data-testid={`email-change-approve-${r.user.employee_id ?? r.user.id}`} onClick={() => setAct({ r, decision: 'approve' })}><Check size={14} />{t('emailChange.approve')}</button>
        <button className="btn" data-testid={`email-change-reject-${r.user.employee_id ?? r.user.id}`} onClick={() => setAct({ r, decision: 'reject' })}><X size={14} />{t('emailChange.reject')}</button>
      </span>) },
  ];
  return (
    <div>
      <StandardTable<EmailChangeRequestAdmin> screen="users-email-changes" testid="email-changes" noun="items" cols={cols} rows={items} rowId={(r) => r.id} rowTestId={(r) => `email-change-row-${r.user.employee_id ?? r.user.id}`}
        loading={q.isLoading} empty={t('emailChange.empty')} exportName="email-changes" />
      {act && (
        <FormDialog open onClose={() => { decide.reset(); setAct(null); setCheck(''); }} testid="email-change-dialog" busy={decide.isPending} error={decide.isError ? errText(decide.error, t) : null}
          title={t(act.decision === 'approve' ? 'emailChange.approve_title' : 'emailChange.reject_title', { name: act.r.user.display_name })} submitLabel={t(`emailChange.${act.decision}`)}
          disabled={needsCheck && check.trim().length < 3}
          onSubmit={(reason) => decide.mutate({ id: act.r.id, decision: act.decision, reason, ...(needsCheck ? { identity_check: check.trim() } : {}) },
            { onSuccess: () => { toast(t(`emailChange.done_${act.decision}`)); setAct(null); setCheck(''); } })}>
          <p className="rounded-md bg-card2 p-2 text-sm" dir="auto">{t('emailChange.dialog_body', { old: act.r.old_email, new: act.r.new_email })}</p>
          {act.decision === 'approve' && <p className="text-sm text-mute">{t('emailChange.approve_note')}</p>}
          {needsCheck && (
            <div>
              <p className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="email-change-unverified">{t('emailChange.unverified_note')}</p>
              <label htmlFor="email-change-check" className="mt-2 block text-sm font-semibold">{t('emailChange.identity_check')}</label>
              <textarea id="email-change-check" data-testid="email-change-check" className="input mt-1 min-h-16" value={check} onChange={(e) => setCheck(e.target.value)} />
            </div>
          )}
        </FormDialog>
      )}
    </div>
  );
}

/** Contract 0.12.6 (D156): phone change requests waiting for an admin (same deciders as the email change). */
function PhoneChangesTab() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = usePhoneChangeRequests(true);
  const decide = useDecidePhoneChange();
  const [act, setAct] = useState<{ r: PhoneChangeRequestAdmin; decision: 'approve' | 'reject' } | null>(null);
  const items = q.data?.items ?? [];
  const shown = (v: string | null) => v ?? t('profile.phone_none');
  if (q.isError) return <p className="card p-4 text-mute" data-testid="phone-changes-forbidden">{errText(q.error, t)}</p>;
  const cols: StdCol<PhoneChangeRequestAdmin>[] = [
    { id: 'name', label: t('users.name'), w: 220, min: 120, cell: (r) => <span className="inline-flex items-baseline gap-1">{r.user.display_name}{r.user.employee_id && <IdBadge employeeId={r.user.employee_id} />}</span>, text: (r) => `${r.user.display_name} ${r.user.employee_id ?? ''}` },
    { id: 'old', label: t('phoneChange.old'), w: 200, min: 100, cell: (r) => <span className="text-mute" dir="ltr">{shown(r.old_phone)}</span>, text: (r) => shown(r.old_phone) },
    { id: 'new', label: t('phoneChange.new'), w: 200, min: 100, cell: (r) => <span className="font-semibold" dir="ltr">{shown(r.new_phone)}</span>, text: (r) => shown(r.new_phone) },
    { id: 'requested', label: t('emailChange.requested'), w: 160, min: 100, cell: (r) => <span className="text-xs">{fmtDateTime(r.requested_at, i18n.language)}</span>, text: (r) => fmtDateTime(r.requested_at, i18n.language) },
    { id: 'actions', label: '', w: 240, min: 160, multi: true, action: true, text: () => '', cell: (r) => (
      <span className="inline-flex gap-1">
        <button className="btn" data-testid={`phone-change-approve-${r.user.employee_id ?? r.user.id}`} onClick={() => setAct({ r, decision: 'approve' })}><Check size={14} />{t('emailChange.approve')}</button>
        <button className="btn" data-testid={`phone-change-reject-${r.user.employee_id ?? r.user.id}`} onClick={() => setAct({ r, decision: 'reject' })}><X size={14} />{t('emailChange.reject')}</button>
      </span>) },
  ];
  return (
    <div>
      <StandardTable<PhoneChangeRequestAdmin> screen="users-phone-changes" testid="phone-changes" noun="items" cols={cols} rows={items} rowId={(r) => r.id} rowTestId={(r) => `phone-change-row-${r.user.employee_id ?? r.user.id}`}
        loading={q.isLoading} empty={t('phoneChange.empty')} exportName="phone-changes" />
      {act && (
        <FormDialog open onClose={() => { decide.reset(); setAct(null); }} testid="phone-change-dialog" busy={decide.isPending} error={decide.isError ? errText(decide.error, t) : null}
          title={t(act.decision === 'approve' ? 'phoneChange.approve_title' : 'phoneChange.reject_title', { name: act.r.user.display_name })} submitLabel={t(`emailChange.${act.decision}`)}
          onSubmit={(reason) => decide.mutate({ id: act.r.id, decision: act.decision, reason }, { onSuccess: () => { toast(t(`phoneChange.done_${act.decision}`)); setAct(null); } })}>
          <p className="rounded-md bg-card2 p-2 text-sm" dir="auto">{t('phoneChange.dialog_body', { old: shown(act.r.old_phone), new: shown(act.r.new_phone) })}</p>
          {act.decision === 'approve' && <p className="text-sm text-mute">{t('phoneChange.approve_note')}</p>}
        </FormDialog>
      )}
    </div>
  );
}

export function Users() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const me = useMe(true);
  const loc = useLocation();
  const search = new URLSearchParams(loc.search);
  // The list views (Departments, Invitations, Email and Phone changes) are tabs of the strip above (PeopleAdmin); Deleted is a Status value.
  const rawView = search.get('view') ?? (search.has('email_changes') ? 'email_changes' : search.has('phone_changes') ? 'phone_changes' : '');
  const canList = !!me.data?.effective.nav.includes('admin.users' as never);
  const canDecide = canDecideChanges(me.data);
  const online = loc.pathname.startsWith('/admin/online');
  const listView = canList && (USERS_VIEWS as readonly string[]).includes(rawView) && !(['email_changes', 'phone_changes'].includes(rawView) && !canDecide) ? (rawView as UsersView) : null;
  const [act, setAct] = useState<Act | null>(null);
  const [f, setF] = useState({ q: '', status: '', role_id: '' });
  const deleted = f.status === 'deleted';
  // the + Filter tree of the screen users (the module view grant of the list applies to it as well)
  const [adv, setAdv] = useState('');
  const [sel, setSel] = useState<Record<string, User>>({});
  const [dlg, setDlg] = useState(false);
  const [creating, setCreating] = useState(false);
  const [inviting, setInviting] = useState(false);
  const canCreate = isAdmin(me.data) || !!me.data?.effective.grants.some((g) => (g.action as string) === 'create' && ['users', 'admin.users'].includes(g.module_key as string));
  const users = useUsers({ ...f, status: deleted ? '' : f.status, filter: adv || undefined }), roles = useRoles();
  const items = users.data?.items ?? [];
  const chosen = Object.values(sel);
  const toggle = (u: User) => setSel((s) => { const n = { ...s }; if (n[u.id]) delete n[u.id]; else n[u.id] = u; return n; });
  const uid = (u: User) => u.employee_id ?? u.id;
  const cols: StdCol<User>[] = [
    { id: 'select', label: '', w: 44, min: 44, max: 44, pinned: true, action: true, cell: (u) => <input type="checkbox" aria-label={t('users.select', { name: u.display_name })} data-testid={`user-select-${uid(u)}`} checked={!!sel[u.id]} onChange={() => toggle(u)} />, text: () => '' },
    { id: 'name', label: t('users.name'), w: 220, min: 120, cell: (u) => <span className="inline-flex items-baseline gap-1">{u.display_name}{u.employee_id && <IdBadge employeeId={u.employee_id} />}</span>, text: (u) => `${u.display_name} ${u.employee_id ?? ''}` },
    { id: 'email', label: t('users.email'), w: 240, min: 120, cell: (u) => <span className="text-mute" dir="ltr">{u.email}</span>, text: (u) => u.email ?? '' },
    { id: 'department', label: t('users.department'), w: 160, min: 90, cell: (u) => <span data-testid={`user-dept-${uid(u)}`}>{u.department ? (ar && u.department.name_ar) || u.department.name_en : <span className="text-mute">—</span>}</span>, text: (u) => (u.department ? (ar && u.department.name_ar) || u.department.name_en : '') },
    { id: 'status', label: t('users.status'), w: 140, min: 90, cell: (u) => <span className={`chip ${STATUS_TONE[u.status]}`} data-testid={`user-status-${uid(u)}`}>{t(`userStatus.${u.status}`)}</span>, text: (u) => t(`userStatus.${u.status}`) },
    { id: 'flags', label: t('users.flags'), w: 200, min: 90, multi: true, cell: (u) => <span className="inline-flex flex-wrap gap-1"><LocalBadges user={u} /><TwoFactorBadge user={u} /><MfaBadge user={u} /></span>, text: () => '', action: true },
    { id: 'actions', label: '', w: 360, min: 200, multi: true, action: true, text: () => '', cell: (u) => (
      <span className="inline-flex flex-wrap gap-1">
        <Link className="btn" data-testid={`user-open-${uid(u)}`} to={`/admin/users/${u.id}`}>{t('users.open')}</Link>
        {(u.status === 'suspended' || u.status === 'disabled')
          ? <button className="btn" data-testid={`user-reactivate-${uid(u)}`} onClick={() => setAct({ kind: 'reactivate', user: u })}><RotateCcw size={14} />{t('users.reactivate')}</button>
          : <button className="btn" data-testid={`user-deactivate-${uid(u)}`} disabled={u.id === me.data?.user.id} title={u.id === me.data?.user.id ? t('errors.self_beneficiary') : undefined} onClick={() => setAct({ kind: 'deactivate', user: u })}><UserX size={14} />{t('users.deactivate')}</button>}
        <button className="btn" data-testid={`user-delete-${uid(u)}`} disabled={u.id === me.data?.user.id} title={u.id === me.data?.user.id ? t('errors.self_beneficiary') : undefined} onClick={() => setAct({ kind: 'delete', user: u })}><Trash2 size={14} />{t('users.delete')}</button>
      </span>) },
  ];
  return (
    <div data-testid="page-users">
      {online ? <OnlineNow embedded /> : listView === 'invitations' ? <InvitationsTab /> : listView === 'email_changes' ? <EmailChangesTab /> : listView === 'phone_changes' ? <PhoneChangesTab /> : listView === 'departments' ? <Departments /> : <>
      {deleted ? <>
        <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="input w-auto" data-testid="users-filter-status" aria-label={t('users.status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">{t('users.all_statuses')}</option>
          {['active', 'pending_assignment', 'suspended', 'disabled'].map((s) => <option key={s} value={s}>{t(`userStatus.${s}`)}</option>)}
          <option value="deleted">{t('users.tab_deleted')}</option>
        </select>
        <select className="input w-auto" data-testid="users-filter-role" aria-label={t('users.role')} value={f.role_id} onChange={(e) => setF({ ...f, role_id: e.target.value })}>
          <option value="">{t('users.all_roles')}</option>
          {(roles.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.name_en}</option>)}
        </select>
        <UnifiedFilter screen="users" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />
          <span className="flex-1" />
        {canCreate && <button className="btn" data-testid="users-invite" onClick={() => setInviting(true)}><Mail size={16} />{t('invite.open')}</button>}
        {canCreate && <button className="btn" data-testid="users-new" onClick={() => setCreating(true)}><UserRoundPlus size={16} />{t('newUser.open')}</button>}
        <button className="btn btn-accent" data-testid="users-assign" onClick={() => setDlg(true)}><UserPlus size={16} />{chosen.length ? t('users.assign_selected', { count: chosen.length }) : t('users.assign')}</button>
        </div>
        <DeletedTab />
      </> : (
        <StandardTable<User> screen="users" testid="users-list" noun="items" cols={cols} rows={items} rowId={(u) => u.id} rowTestId={(u) => `user-row-${u.employee_id ?? u.id}`}
          loading={users.isLoading} error={users.isError} onRetry={() => void users.refetch()} empty={t('users.empty')} exportName="users"
          query={f.q} onQuery={(v) => setF({ ...f, q: v })} searchTestId="users-search"
          extra={<>
        <select className="input w-auto" data-testid="users-filter-status" aria-label={t('users.status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">{t('users.all_statuses')}</option>
          {['active', 'pending_assignment', 'suspended', 'disabled'].map((s) => <option key={s} value={s}>{t(`userStatus.${s}`)}</option>)}
          <option value="deleted">{t('users.tab_deleted')}</option>
        </select>
        <select className="input w-auto" data-testid="users-filter-role" aria-label={t('users.role')} value={f.role_id} onChange={(e) => setF({ ...f, role_id: e.target.value })}>
          <option value="">{t('users.all_roles')}</option>
          {(roles.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.name_en}</option>)}
        </select>
        <UnifiedFilter screen="users" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />
          </>}
          primary={<>
        {canCreate && <button className="btn" data-testid="users-invite" onClick={() => setInviting(true)}><Mail size={16} />{t('invite.open')}</button>}
        {canCreate && <button className="btn" data-testid="users-new" onClick={() => setCreating(true)}><UserRoundPlus size={16} />{t('newUser.open')}</button>}
        <button className="btn btn-accent" data-testid="users-assign" onClick={() => setDlg(true)}><UserPlus size={16} />{chosen.length ? t('users.assign_selected', { count: chosen.length }) : t('users.assign')}</button>
        <ScreenSettingsLink screen="users" />
          </>} />
      )}
      </>}
      {act && <ActDialog act={act} onClose={() => setAct(null)} />}
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
      {creating && <CreateUserDialog onClose={() => setCreating(false)} />}
      {dlg && <AssignDialog open onClose={() => { setDlg(false); setSel({}); }} initialMode={chosen.length === 1 ? 'person' : 'role'}
        initialPeople={chosen.map((u) => ({ id: u.id, display_name: u.display_name, employee_id: u.employee_id ?? '' }))} />}
    </div>
  );
}
