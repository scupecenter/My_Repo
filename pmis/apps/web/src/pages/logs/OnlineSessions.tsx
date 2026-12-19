import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { ONLINE_POLL_MS, useAdminSessions, useEndSession, type AdminSession } from '@/api/logs';
import { errText, FormDialog } from '@/components/FormDialog';
import { DeviceIcon, deviceText, stamp, Who } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Active sessions with device and sign-in method. Ending one needs a reason and the step-up dialog (opened by the API client on 401). */
export function OnlineSessions() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const q = useAdminSessions(), end = useEndSession();
  const [target, setTarget] = useState<AdminSession | null>(null);
  const items = q.data ?? [];
  const mine = me.data?.user.employee_id;
  const cols: StdCol<AdminSession>[] = [
    { id: 'user', label: t('logs.o_user'), w: 220, pinned: true, card: 'title', text: (s) => s.user.display_name, cell: (s) => <><Who a={s.user} />{s.user.employee_id === mine && <span className="chip ms-2 bg-openBg text-openInk">{t('online.you')}</span>}</> },
    { id: 'started', label: t('logs.o_started'), w: 150, card: 'line', text: (s) => stamp(s.started_at), cell: (s) => <span className="mono text-xs" dir="ltr">{stamp(s.started_at)}</span> },
    { id: 'last', label: t('logs.o_last'), w: 100, card: 'line', text: (s) => stamp(s.last_activity_at).slice(11), cell: (s) => <span className="mono text-xs" dir="ltr">{stamp(s.last_activity_at).slice(11)}</span> },
    { id: 'screen', label: t('logs.o_screen'), w: 150, text: (s) => s.current_screen ?? '', cell: (s) => <span className="mono text-xs" dir="ltr">{s.current_screen ?? '—'}</span> },
    { id: 'device', label: t('logs.o_device'), w: 130, text: (s) => deviceText(s.device), cell: (s) => <span className="inline-flex items-center gap-1"><DeviceIcon device={s.device} /><span className="hidden lg:inline">{deviceText(s.device)}</span></span> },
    { id: 'ip', label: t('logs.o_ip'), w: 120, text: (s) => s.ip ?? '', cell: (s) => <span className="mono text-xs" dir="ltr">{s.ip ?? '—'}</span> },
    { id: 'auth', label: t('logs.o_auth'), w: 130, card: 'status', text: (s) => `${t(`logs.auth_${s.auth_method}`)}${s.mfa ? ' MFA' : ''}`, cell: (s) => <>{t(`logs.auth_${s.auth_method}`)}{s.mfa && <span className="chip ms-1 bg-doneBg text-doneInk">MFA</span>}</> },
    { id: 'end', label: '', w: 150, action: true, text: () => '', cell: (s) => (s.user.employee_id !== mine ? <button className="btn" data-testid={`session-end-${s.session_id}`} onClick={() => setTarget(s)}><LogOut size={14} />{t('online.end_session')}</button> : null) },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-online-sessions" className="space-y-3">
      <PageHeader title={t('nav.logs.online')} subtitle={t('logs.online_subtitle', { seconds: ONLINE_POLL_MS / 1000 })} />
      {q.isLoading ? <LoadingSkeleton /> : (
        <div className="card p-2" data-testid="sessions-list">
          {items.length > 0 && <StandardTable<AdminSession> screen="online-sessions" testid="sessions-table" cols={cols} rows={items} rowId={(s) => s.session_id} rowTestId={(s) => `asession-${s.session_id}`} noun="items" exportName="online-sessions" />}
          {!items.length && <EmptyState title={t('online.empty')} testid="sessions-empty" />}
        </div>
      )}
      {target && (
        <FormDialog open onClose={() => setTarget(null)} testid="end-session-dialog" title={t('online.end_session')} busy={end.isPending} error={end.isError ? errText(end.error, t) : null}
          onSubmit={(reason) => end.mutate({ session: target, reason }, { onSuccess: () => { toast(t('logs.session_ended')); setTarget(null); } })}>
          <p className="text-sm text-mute">{t('online.revoke_note')}</p>
          <p className="text-sm font-semibold"><Who a={target.user} /></p>
        </FormDialog>
      )}
    </div>
  );
}
