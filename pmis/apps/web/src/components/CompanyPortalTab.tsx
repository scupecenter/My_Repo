import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCreatePortalAssignment, useLockPortalAssignment, usePortalAssignments, usePortalMembers,
  useSetCompanySuspension, useSetPortalMember,
} from '@/api/portal';
import { errText, FormDialog } from './FormDialog';
import { Select } from '@/components/ui/Select';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DOM-33: the Portal tab of a company - members and their status, company
 *  suspension (step-up server-side), and task/PO assignments with end date. */
export function CompanyPortalTab({ partyId }: { partyId: string }) {
  const { t } = useTranslation();
  const members = usePortalMembers(partyId);
  const assignments = usePortalAssignments();
  const setMember = useSetPortalMember();
  const suspension = useSetCompanySuspension();
  const createAssignment = useCreatePortalAssignment();
  const lockAssignment = useLockPortalAssignment();
  const [pending, setPending] = useState<
    | { kind: 'suspend'; suspended: boolean }
    | { kind: 'member'; user_id: string; role: 'member' | 'company_admin'; status: 'active' | 'suspended' }
    | { kind: 'assign' } | { kind: 'lock'; id: string } | null>(null);
  const [userId, setUserId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [poId, setPoId] = useState('');
  const [days, setDays] = useState('90');
  const [msg, setMsg] = useState('');
  const mine = (assignments.data ?? []).filter((a) => !a.party_id || a.party_id === partyId);
  const suspended = (members.data ?? []).some((m) => m.company_suspended);
  const close = () => setPending(null);
  const done = () => { setMsg(t('portal.admin_done')); close(); };

  return (
    <section className="card space-y-4 p-4" data-testid="company-portal">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('portal.admin_title')}</h2>
        <span className="chip">{suspended ? t('portal.admin_suspended') : t('portal.admin_active')}</span>
        <button type="button" className="btn" data-testid="portal-suspension"
          onClick={() => setPending({ kind: 'suspend', suspended: !suspended })}>
          {suspended ? t('portal.admin_reactivate_company') : t('portal.admin_suspend_company')}</button>
      </div>
      <div>
        <h3 className="font-semibold">{t('portal.admin_members')}</h3>
        {(members.data ?? []).length === 0 && <p className="text-sm text-mute">{t('portal.admin_no_members')}</p>}
        <ul className="space-y-1 text-sm" data-testid="portal-member-list">
          {(members.data ?? []).map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center gap-2" data-testid={`portal-member-${m.user_id}`}>
              <span dir="ltr" className="mono">{m.user_id.slice(0, 8)}</span>
              <span className="chip">{t(`portal.admin_role_${m.role}`)}</span>
              <span className="chip">{t(`portal.admin_status_${m.status}`)}</span>
              <button type="button" className="btn" data-testid={`portal-member-toggle-${m.user_id}`}
                onClick={() => setPending({ kind: 'member', user_id: m.user_id,
                  role: m.role === 'company_admin' ? 'company_admin' : 'member',
                  status: m.status === 'active' ? 'suspended' : 'active' })}>
                {m.status === 'active' ? t('portal.admin_suspend') : t('portal.admin_reactivate')}</button>
            </li>))}
        </ul>
      </div>
      <div>
        <h3 className="font-semibold">{t('portal.admin_assignments')}</h3>
        <ul className="space-y-1 text-sm" data-testid="portal-assignment-list">
          {mine.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2" data-testid={`portal-assignment-${a.id}`}>
              <span>{a.display_name ?? a.email ?? a.user_id.slice(0, 8)}</span>
              <span className="chip">{t(`portal.admin_assignment_${a.state}`)}</span>
              {a.valid_to && <span className="text-mute">{t('portal.admin_until', { when: a.valid_to.slice(0, 10) })}</span>}
              {(a.state === 'pending' || a.state === 'open') && (
                <button type="button" className="btn" data-testid={`portal-assignment-lock-${a.id}`}
                  onClick={() => setPending({ kind: 'lock', id: a.id })}>{t('portal.admin_lock')}</button>)}
            </li>))}
        </ul>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">{t('portal.admin_member')}
            <Select className="input mt-1 w-full" data-testid="portal-assign-user" value={userId}
              onChange={(e) => setUserId(e.target.value)}>
              <option value="">{t('portal.admin_pick_member')}</option>
              {(members.data ?? []).filter((m) => m.status === 'active').map((m) => (
                <option key={m.user_id} value={m.user_id}>{m.user_id.slice(0, 8)} · {t(`portal.admin_role_${m.role}`)}</option>))}
            </Select></label>
          <label className="text-sm">{t('portal.admin_task_id')}
            <input className="input mt-1 w-full" dir="ltr" data-testid="portal-assign-task" value={taskId}
              onChange={(e) => setTaskId(e.target.value)} /></label>
          <label className="text-sm">{t('portal.admin_po_id')}
            <input className="input mt-1 w-full" dir="ltr" data-testid="portal-assign-po" value={poId}
              onChange={(e) => setPoId(e.target.value)} /></label>
          <label className="text-sm">{t('portal.admin_days')}
            <input className="input mt-1 w-full" inputMode="numeric" data-testid="portal-assign-days" value={days}
              onChange={(e) => setDays(e.target.value)} /></label>
        </div>
        <button type="button" className="btn btn-accent mt-2" data-testid="portal-assign-create"
          disabled={!UUID.test(userId) || (!UUID.test(taskId) && !UUID.test(poId))}
          onClick={() => setPending({ kind: 'assign' })}>{t('portal.admin_assign')}</button>
      </div>
      {msg && <p role="status" className="text-sm" data-testid="portal-admin-msg">{msg}</p>}
      {pending?.kind === 'suspend' && (
        <FormDialog open onClose={close} testid="portal-dialog" title={t('portal.admin_title')}
          busy={suspension.isPending} error={suspension.isError ? errText(suspension.error, t) : null}
          onSubmit={(reason) => suspension.mutate({ party_id: partyId, suspended: pending.suspended, reason },
            { onSuccess: done })}>
          <p className="text-sm text-mute">{t('portal.admin_suspend_note')}</p>
        </FormDialog>)}
      {pending?.kind === 'member' && (
        <FormDialog open onClose={close} testid="portal-dialog" title={t('portal.admin_members')}
          busy={setMember.isPending} error={setMember.isError ? errText(setMember.error, t) : null}
          onSubmit={() => setMember.mutate({ user_id: pending.user_id, party_id: partyId,
            role: pending.role, status: pending.status }, { onSuccess: done })}>
          <p className="text-sm text-mute">{t('portal.admin_member_note')}</p>
        </FormDialog>)}
      {pending?.kind === 'assign' && (
        <FormDialog open onClose={close} testid="portal-dialog" title={t('portal.admin_assignments')}
          busy={createAssignment.isPending}
          error={createAssignment.isError ? errText(createAssignment.error, t) : null}
          onSubmit={(reason) => createAssignment.mutate({ user_id: userId,
            ...(UUID.test(taskId) ? { task_id: taskId } : {}),
            ...(UUID.test(poId) ? { procurement_record_id: poId } : {}),
            days: Math.max(1, Number(days) || 90), reason }, { onSuccess: done })}>
          <p className="text-sm text-mute">{t('portal.admin_assign_note')}</p>
        </FormDialog>)}
      {pending?.kind === 'lock' && (
        <FormDialog open onClose={close} testid="portal-dialog" title={t('portal.admin_assignments')}
          busy={lockAssignment.isPending} error={lockAssignment.isError ? errText(lockAssignment.error, t) : null}
          onSubmit={(reason) => lockAssignment.mutate({ id: pending.id, close: true, reason },
            { onSuccess: done })}>
          <p className="text-sm text-mute">{t('portal.admin_lock_note')}</p>
        </FormDialog>)}
    </section>
  );
}
