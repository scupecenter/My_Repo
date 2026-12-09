import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { LIVE_POLL_MS, useActiveSessions, useRevokeSessions } from '@/api/settings';
import type { ActiveSession } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PersonTag } from '@/components/PersonTag';
import { useToast } from '@/components/Toast';
import { isAdmin } from '@/lib/perm';
import { StandardTable, type StdCol } from '@/components/StandardTable';

type Target = { session: ActiveSession } | { user: ActiveSession['user'] };

/** `embedded`: shown as a sub-tab of Users, so the tab label is the title. */
export function OnlineNow({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const [f, setF] = useState({ q: '', status: '' });
  const list = useActiveSessions(f), revoke = useRevokeSessions();
  const [target, setTarget] = useState<Target | null>(null);
  const admin = isAdmin(me.data);
  const items = list.data ?? [];
  const when = (s: string) => new Date(s).toISOString().replace('T', ' ').slice(11, 19);
  const ocols: StdCol<ActiveSession>[] = [
    { id: 'user', label: t('online.col_user'), w: 220, pinned: true, cell: (s) => <><PersonTag name={s.user.display_name} employeeId={s.user.employee_id} />{s.is_current && <span className="chip ms-2 bg-openBg text-openInk" data-testid="session-own">{t('online.you')}</span>}</>, text: (s) => s.user.display_name },
    { id: 'status', label: t('online.col_status'), w: 110, cell: (s) => <span className={`chip ${s.status === 'online' ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{t(`online.${s.status}`)}</span>, text: (s) => t(`online.${s.status}`) },
    { id: 'last', label: t('online.col_last'), w: 100, cell: (s) => <span className="mono text-xs">{when(s.last_activity_at)}</span>, text: (s) => when(s.last_activity_at) },
    { id: 'screen', label: t('online.col_screen'), w: 200, cell: (s) => <span className="mono text-xs" dir="ltr">{s.current_screen ?? '—'}</span>, text: (s) => (s.current_screen ?? '') },
    { id: 'since', label: t('online.col_since'), w: 100, cell: (s) => <span className="mono text-xs">{when(s.signed_in_at)}</span>, text: (s) => when(s.signed_in_at) },
    { id: 'client', label: t('online.col_client'), w: 110, cell: (s) => t(`online.client_${s.client_type}`), text: (s) => t(`online.client_${s.client_type}`) },
    ...(admin ? [{ id: 'ip', label: 'IP', w: 130, cell: (s: ActiveSession) => <span className="mono text-xs" dir="ltr">{s.ip ?? '—'}</span>, text: (s: ActiveSession) => (s.ip ?? '') }] as StdCol<ActiveSession>[] : []),
    { id: 'actions', label: '', w: 240, action: true, text: () => '', cell: (s) => (!s.is_current && (
      <span className="inline-flex gap-1">
        <button className="btn" data-testid={`session-revoke-${s.session_id}`} onClick={() => setTarget({ session: s })}><LogOut size={14} />{t('online.end_session')}</button>
        <button className="btn" data-testid={`user-revoke-${s.user.employee_id}-${s.session_id}`} onClick={() => setTarget({ user: s.user })}>{t('online.end_all')}</button>
      </span>)) },
  ];
  return (
    <div data-testid="page-online" className="space-y-3">
      <div>{!embedded && <h2 className="text-lg font-bold">{t('nav.admin.online')}</h2>}<p className="text-mute">{t('online.subtitle', { seconds: LIVE_POLL_MS / 1000 })}</p></div>
      <StandardTable<ActiveSession> screen="online-sessions" testid="online" cols={ocols} rows={items} loading={list.isPending}
        rowId={(s) => s.session_id} rowTestId={(s) => `session-${s.session_id}`} rowAttrs={(s) => ({ 'data-status': s.status })}
        empty={t('online.empty')} exportName="online-sessions" noun="items"
        query={f.q} onQuery={(v) => setF({ ...f, q: v })} searchTestId="online-search"
        extra={<select className="input w-auto" data-testid="online-status" aria-label={t('users.status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">{t('users.all_statuses')}</option><option value="online">{t('online.online')}</option><option value="idle">{t('online.idle')}</option></select>} />
      {target && (
        <FormDialog open onClose={() => setTarget(null)} testid="revoke-session-dialog" title={t('session' in target ? 'online.end_session' : 'online.end_all')} busy={revoke.isPending} error={revoke.isError ? errText(revoke.error, t) : null}
          onSubmit={(reason) => revoke.mutate({ ...('session' in target ? { session: target.session } : { user: target.user }), reason }, { onSuccess: (r) => { toast(t('online.revoked', { count: r.revoked_count })); setTarget(null); } })}>
          <p className="text-sm text-mute">{t('online.revoke_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}
