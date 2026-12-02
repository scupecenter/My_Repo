import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useAdminSessions, type AdminSession } from '@/api/logs';
import { LIVE_POLL_MS, useActiveSessions, useRevokeSessions } from '@/api/settings';
import type { ActiveSession } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { DeviceIcon, deviceText } from '@/components/logs/bits';
import { PersonTag } from '@/components/PersonTag';
import { useToast } from '@/components/Toast';
import { isAdmin } from '@/lib/perm';

type Target = { session: ActiveSession } | { user: ActiveSession['user'] };

/** `embedded`: shown as a sub-tab of Users, so the tab label is the title. N-124: the one Online now page - the old
 * Logs > Online now (sessions) page redirected here; its device and sign-in-method detail is merged in below. */
export function OnlineNow({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const [f, setF] = useState({ q: '', status: '' });
  const list = useActiveSessions(f), revoke = useRevokeSessions();
  // The logs-screen session detail (device, sign-in method, MFA) joins on the session id; a reader without the admin
  // sessions right still gets the full list and actions, just without those two columns' values.
  const detail = useAdminSessions();
  const bySession = new Map<string, AdminSession>((detail.data ?? []).map((d) => [d.session_id, d]));
  const [target, setTarget] = useState<Target | null>(null);
  const admin = isAdmin(me.data);
  const items = list.data ?? [];
  const when = (s: string) => new Date(s).toISOString().replace('T', ' ').slice(11, 19);
  return (
    <div data-testid="page-online" className="space-y-3">
      <div>{!embedded && <h2 className="text-lg font-bold">{t('nav.admin.online')}</h2>}<p className="text-mute">{t('online.subtitle', { seconds: LIVE_POLL_MS / 1000 })}</p></div>
      <div className="flex flex-wrap gap-2">
        <input className="input max-w-64" data-testid="online-search" aria-label={t('users.search')} placeholder={t('users.search')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select className="input w-auto" data-testid="online-status" aria-label={t('users.status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">{t('users.all_statuses')}</option><option value="online">{t('online.online')}</option><option value="idle">{t('online.idle')}</option></select>
      </div>
      <div className="card overflow-x-auto"><table className="w-full text-sm">
        <thead className="border-b border-line bg-card2 text-mute"><tr>{['user', 'status', 'last', 'screen', 'since', 'client'].map((k) => <th key={k} className="p-2 text-start">{t(`online.col_${k}`)}</th>)}<th className="p-2 text-start">{t('logs.o_device')}</th><th className="p-2 text-start">{t('logs.o_auth')}</th>{admin && <th className="p-2 text-start">IP</th>}<th className="p-2" /></tr></thead>
        <tbody data-testid="online-list">
          {items.map((s) => { const d = bySession.get(s.session_id); return (
            <tr key={s.session_id} className="border-b border-line" data-testid={`session-${s.session_id}`} data-status={s.status}>
              <td className="p-2"><PersonTag name={s.user.display_name} employeeId={s.user.employee_id} />{s.is_current && <span className="chip ms-2 bg-openBg text-openInk" data-testid="session-own">{t('online.you')}</span>}</td>
              <td className="p-2"><span className={`chip ${s.status === 'online' ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{t(`online.${s.status}`)}</span></td>
              <td className="mono p-2 text-xs">{when(s.last_activity_at)}</td><td className="mono p-2 text-xs" dir="ltr">{s.current_screen ?? '—'}</td><td className="mono p-2 text-xs">{when(s.signed_in_at)}</td><td className="p-2">{t(`online.client_${s.client_type}`)}</td>
              <td className="p-2">{d ? <span className="inline-flex items-center gap-1"><DeviceIcon device={d.device} /><span className="hidden lg:inline">{deviceText(d.device)}</span></span> : '—'}</td>
              <td className="p-2">{d ? <>{t(`logs.auth_${d.auth_method}`)}{d.mfa && <span className="chip ms-1 bg-doneBg text-doneInk">MFA</span>}</> : '—'}</td>
              {admin && <td className="mono p-2 text-xs" dir="ltr">{s.ip ?? d?.ip ?? '—'}</td>}
              <td className="p-2 text-end">{!s.is_current && (
                <span className="inline-flex gap-1">
                  <button className="btn" data-testid={`session-revoke-${s.session_id}`} onClick={() => setTarget({ session: s })}><LogOut size={14} />{t('online.end_session')}</button>
                  <button className="btn" data-testid={`user-revoke-${s.user.employee_id}-${s.session_id}`} onClick={() => setTarget({ user: s.user })}>{t('online.end_all')}</button></span>)}</td>
            </tr> ); })}
          {list.isSuccess && !items.length && <tr><td colSpan={8} className="p-6 text-center text-mute" data-testid="online-empty">{t('online.empty')}</td></tr>}
        </tbody>
      </table></div>
      {target && (
        <FormDialog open onClose={() => setTarget(null)} testid="revoke-session-dialog" title={t('session' in target ? 'online.end_session' : 'online.end_all')} busy={revoke.isPending} error={revoke.isError ? errText(revoke.error, t) : null}
          onSubmit={(reason) => revoke.mutate({ ...('session' in target ? { session: target.session } : { user: target.user }), reason }, { onSuccess: (r) => { toast(t('online.revoked', { count: r.revoked_count })); setTarget(null); } })}>
          <p className="text-sm text-mute">{t('online.revoke_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}
