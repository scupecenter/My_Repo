import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { LIVE_POLL_MS, useActiveSessions, useRevokeSessions } from '@/api/settings';
import type { ActiveSession } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { PersonTag } from '@/components/PersonTag';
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
    { id: 'user', label: t('online.col_user'), w: 220, pinned: true, card: 'title', cell: (s) => <><PersonTag name={s.user.display_name} employeeId={s.user.employee_id} />{s.is_current && <span className="chip ms-2 bg-openBg text-openInk" data-testid="session-own">{t('online.you')}</span>}</>, text: (s) => `${s.user.display_name} ${s.user.employee_id}`, groupable: true },
    { id: 'status', label: t('online.col_status'), w: 110, card: 'status', cell: (s) => <span className={`chip ${s.status === 'online' ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{t(`online.${s.status}`)}</span>, text: (s) => t(`online.${s.status}`), groupable: true },
    { id: 'last', label: t('online.col_last'), w: 110, card: 'line', cell: (s) => <span className="mono text-xs">{when(s.last_activity_at)}</span>, text: (s) => when(s.last_activity_at) },
    { id: 'screen', label: t('online.col_screen'), w: 160, card: 'line', cell: (s) => <span className="mono text-xs" dir="ltr">{s.current_screen ?? '—'}</span>, text: (s) => s.current_screen ?? '' },
    { id: 'since', label: t('online.col_since'), w: 110, cell: (s) => <span className="mono text-xs">{when(s.signed_in_at)}</span>, text: (s) => when(s.signed_in_at) },
    { id: 'client', label: t('online.col_client'), w: 200, cell: (s) => <span className="text-xs">{t(`online.client_${s.client_type}`)}</span>, text: (s) => t(`online.client_${s.client_type}`) },
    ...(admin ? [{ id: 'ip', label: 'IP', w: 130, cell: (s: ActiveSession) => <span className="mono text-xs" dir="ltr">{s.ip ?? '—'}</span>, text: (s: ActiveSession) => s.ip ?? '' } as StdCol<ActiveSession>] : []),
    { id: 'act', label: '', w: 280, action: true, multi: true, cell: (s) => !s.is_current ? (
      <span className="inline-flex gap-1">
        <button className="btn" data-testid={`session-revoke-${s.session_id}`} onClick={() => setTarget({ session: s })}><LogOut size={14} />{t('online.end_session')}</button>
        <button className="btn" data-testid={`user-revoke-${s.user.employee_id}-${s.session_id}`} onClick={() => setTarget({ user: s.user })}>{t('online.end_all')}</button></span>) : null, text: () => '' },
  ];
  return (
    <div data-testid="page-online" className="space-y-3">
      <div>{!embedded && <h2 className="text-lg font-bold">{t('nav.admin.online')}</h2>}<p className="text-mute">{t('online.subtitle', { seconds: LIVE_POLL_MS / 1000 })}</p></div>
      <StandardTable screen="online-now" testid="online" cols={cols} rows={items} rowId={(s) => s.session_id} rowTestId={(s) => `session-${s.session_id}`} rowAttrs={(s) => ({ 'data-status': s.status })}
        loading={list.isLoading} empty={t('online.empty')} noun="items" exportName="online-now" query={f.q} onQuery={(q) => setF({ ...f, q })} searchTestId="online-search"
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
