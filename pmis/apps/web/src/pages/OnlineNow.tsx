import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { LIVE_POLL_MS, useActiveSessions, useRevokeSessions } from '@/api/settings';
import type { ActiveSession } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PersonTag } from '@/components/PersonTag';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';
import { isAdmin } from '@/lib/perm';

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
  const cols: StdCol<ActiveSession>[] = [
    { id: 'user', label: t('online.col_user'), w: 220, pinned: true, text: (s) => s.user.display_name ?? s.user.employee_id ?? '', cell: (s) => <><PersonTag name={s.user.display_name} employeeId={s.user.employee_id} />{s.is_current && <span className="chip ms-2 bg-openBg text-openInk" data-testid="session-own">{t('online.you')}</span>}</> },
    { id: 'status', label: t('online.col_status'), w: 110, text: (s) => t(`online.${s.status}`), cell: (s) => <span className={`chip ${s.status === 'online' ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{t(`online.${s.status}`)}</span> },
    { id: 'last', label: t('online.col_last'), w: 100, text: (s) => when(s.last_activity_at), cell: (s) => <span className="mono text-xs">{when(s.last_activity_at)}</span> },
    { id: 'screen', label: t('online.col_screen'), w: 160, text: (s) => s.current_screen ?? '', cell: (s) => <span className="mono text-xs" dir="ltr">{s.current_screen ?? '—'}</span> },
    { id: 'since', label: t('online.col_since'), w: 100, text: (s) => when(s.signed_in_at), cell: (s) => <span className="mono text-xs">{when(s.signed_in_at)}</span> },
    { id: 'client', label: t('online.col_client'), w: 110, text: (s) => t(`online.client_${s.client_type}`), cell: (s) => <>{t(`online.client_${s.client_type}`)}</> },
    ...(admin ? [{ id: 'ip', label: 'IP', w: 120, text: (s: ActiveSession) => s.ip ?? '', cell: (s: ActiveSession) => <span className="mono text-xs" dir="ltr">{s.ip ?? '—'}</span> }] : []),
    { id: 'act', label: '', w: 260, action: true, multi: true, text: () => '', cell: (s) => (!s.is_current ? (
      <span className="inline-flex gap-1">
        <button className="btn" data-testid={`session-revoke-${s.session_id}`} onClick={() => setTarget({ session: s })}><LogOut size={14} />{t('online.end_session')}</button>
        <button className="btn" data-testid={`user-revoke-${s.user.employee_id}-${s.session_id}`} onClick={() => setTarget({ user: s.user })}>{t('online.end_all')}</button></span>) : null) },
  ];
  return (
    <div data-testid="page-online" className="space-y-3">
      <div>{!embedded && <h2 className="text-lg font-bold">{t('nav.admin.online')}</h2>}<p className="text-mute">{t('online.subtitle', { seconds: LIVE_POLL_MS / 1000 })}</p></div>
      <div className="flex flex-wrap gap-2">
        <input className="input max-w-64" data-testid="online-search" aria-label={t('users.search')} placeholder={t('users.search')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select className="input w-auto" data-testid="online-status" aria-label={t('users.status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">{t('users.all_statuses')}</option><option value="online">{t('online.online')}</option><option value="idle">{t('online.idle')}</option></select>
      </div>
      <StandardTable<ActiveSession> screen="online-now" export={false} testid="online" cols={cols} rows={items} rowId={(r) => r.session_id} rowTestId={(r) => `session-${r.session_id}`} rowAttrs={(r) => ({ 'data-status': r.status })}
        loading={list.isLoading} empty={t('online.empty')} exportName="online-now" noun="items" />
      {target && (
        <FormDialog open onClose={() => setTarget(null)} testid="revoke-session-dialog" title={t('session' in target ? 'online.end_session' : 'online.end_all')} busy={revoke.isPending} error={revoke.isError ? errText(revoke.error, t) : null}
          onSubmit={(reason) => revoke.mutate({ ...('session' in target ? { session: target.session } : { user: target.user }), reason }, { onSuccess: (r) => { toast(t('online.revoked', { count: r.revoked_count })); setTarget(null); } })}>
          <p className="text-sm text-mute">{t('online.revoke_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}
