import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { ONLINE_POLL_MS, useAdminSessions, useEndSession, type AdminSession } from '@/api/logs';
import { errText, FormDialog } from '@/components/FormDialog';
import { DeviceIcon, deviceText, stamp, Who } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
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
    { id: 'user', label: t('logs.o_user'), w: 220, pinned: true, card: 'title', groupable: true, cell: (s) => <><Who a={s.user} />{s.user.employee_id === mine && <span className="chip ms-2 bg-openBg text-openInk">{t('online.you')}</span>}</>, text: (s) => `${s.user.display_name} ${s.user.employee_id}` },
    { id: 'started', label: t('logs.o_started'), w: 170, card: 'line', cell: (s) => <span className="mono text-xs" dir="ltr">{stamp(s.started_at)}</span>, text: (s) => stamp(s.started_at) },
    { id: 'last', label: t('logs.o_last'), w: 100, cell: (s) => <span className="mono text-xs" dir="ltr">{stamp(s.last_activity_at).slice(11)}</span>, text: (s) => stamp(s.last_activity_at) },
    { id: 'screen', label: t('logs.o_screen'), w: 160, card: 'line', cell: (s) => <span className="mono text-xs" dir="ltr">{s.current_screen ?? '—'}</span>, text: (s) => s.current_screen ?? '' },
    { id: 'device', label: t('logs.o_device'), w: 150, groupable: true, cell: (s) => <span className="inline-flex items-center gap-1"><DeviceIcon device={s.device} /><span className="hidden lg:inline">{deviceText(s.device)}</span></span>, text: (s) => deviceText(s.device) },
    { id: 'ip', label: t('logs.o_ip'), w: 130, cell: (s) => <span className="mono text-xs" dir="ltr">{s.ip ?? '—'}</span>, text: (s) => s.ip ?? '' },
    { id: 'auth', label: t('logs.o_auth'), w: 140, card: 'status', groupable: true, cell: (s) => <>{t(`logs.auth_${s.auth_method}`)}{s.mfa && <span className="chip ms-1 bg-doneBg text-doneInk">MFA</span>}</>, text: (s) => `${t(`logs.auth_${s.auth_method}`)}${s.mfa ? ' MFA' : ''}` },
    { id: 'act', label: '', w: 170, action: true, cell: (s) => s.user.employee_id !== mine ? <button className="btn" data-testid={`session-end-${s.session_id}`} onClick={() => setTarget(s)}><LogOut size={14} />{t('online.end_session')}</button> : null, text: () => '' },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-online-sessions" className="space-y-3">
      <PageHeader title={t('nav.logs.online')} subtitle={t('logs.online_subtitle', { seconds: ONLINE_POLL_MS / 1000 })} />
      <StandardTable screen="log-online-sessions" testid="sessions" cols={cols} rows={items} rowId={(s) => s.session_id} rowTestId={(s) => `asession-${s.session_id}`} loading={q.isLoading} empty={t('online.empty')} noun="items" exportName="online-sessions" />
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
