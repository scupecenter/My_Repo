import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { ONLINE_POLL_MS, useAdminSessions, useEndSession, type AdminSession } from '@/api/logs';
import { errText, FormDialog } from '@/components/FormDialog';
import { DeviceIcon, deviceText, stamp, Who } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { StandardTable, type StdCol } from '@/components/StandardTable';

/** Active sessions with device and sign-in method. Ending one needs a reason and the step-up dialog (opened by the API client on 401). */
export function OnlineSessions() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const q = useAdminSessions(), end = useEndSession();
  const [target, setTarget] = useState<AdminSession | null>(null);
  const items = q.data ?? [];
  const mine = me.data?.user.employee_id;
  const scols: StdCol<AdminSession>[] = [
    { id: 'user', label: t('logs.o_user'), w: 220, pinned: true, cell: (s) => <><Who a={s.user} />{s.user.employee_id === mine && <span className="chip ms-2 bg-openBg text-openInk">{t('online.you')}</span>}</>, text: (s) => s.user.display_name },
    { id: 'started', label: t('logs.o_started'), w: 160, cell: (s) => <span className="mono text-xs" dir="ltr">{stamp(s.started_at)}</span>, text: (s) => stamp(s.started_at) },
    { id: 'last', label: t('logs.o_last'), w: 90, cell: (s) => <span className="mono text-xs" dir="ltr">{stamp(s.last_activity_at).slice(11)}</span>, text: (s) => stamp(s.last_activity_at).slice(11) },
    { id: 'screen', label: t('logs.o_screen'), w: 200, cell: (s) => <span className="mono text-xs" dir="ltr">{s.current_screen ?? '—'}</span>, text: (s) => (s.current_screen ?? '') },
    { id: 'device', label: t('logs.o_device'), w: 140, cell: (s) => <span className="inline-flex items-center gap-1"><DeviceIcon device={s.device} /><span className="hidden lg:inline">{deviceText(s.device)}</span></span>, text: (s) => deviceText(s.device) },
    { id: 'ip', label: t('logs.o_ip'), w: 120, cell: (s) => <span className="mono text-xs" dir="ltr">{s.ip ?? '—'}</span>, text: (s) => (s.ip ?? '') },
    { id: 'auth', label: t('logs.o_auth'), w: 130, cell: (s) => <>{t(`logs.auth_${s.auth_method}`)}{s.mfa && <span className="chip ms-1 bg-doneBg text-doneInk">MFA</span>}</>, text: (s) => t(`logs.auth_${s.auth_method}`) },
    { id: 'actions', label: '', w: 140, action: true, text: () => '', cell: (s) => <span className="text-end">{s.user.employee_id !== mine && <button className="btn" data-testid={`session-end-${s.session_id}`} onClick={() => setTarget(s)}><LogOut size={14} />{t('online.end_session')}</button>}</span> },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-online-sessions" className="space-y-3">
      <PageHeader title={t('nav.logs.online')} subtitle={t('logs.online_subtitle', { seconds: ONLINE_POLL_MS / 1000 })} />
      {q.isLoading ? <LoadingSkeleton /> : (
        <StandardTable<AdminSession> screen="online-sessions-log" testid="sessions" cols={scols} rows={items}
          rowId={(s) => s.session_id} rowTestId={(s) => `asession-${s.session_id}`}
          empty={t('online.empty')} exportName="online-sessions" noun="items" />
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
