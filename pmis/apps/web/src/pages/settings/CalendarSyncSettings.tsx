import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCalendarSyncAdmin, useSetCalendarSync, useSetCalendarSyncApp, useClearCalendarSyncApp, useTestCalendarSyncApp, type CalProvider } from '@/api/calendarSync';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

type Dlg = { t: 'cfg' } | { t: 'app'; provider: CalProvider };
const PROVIDERS: CalProvider[] = ['google', 'microsoft'];

/**
 * Settings, SLA and time, Calendar: two-way sync with Google and Outlook (N-087, contract 0.15.1620). OFF by default. The OAuth client of each provider is entered here; the secret is
 * write-only (encrypted, never shown again). Every change has a reason and an audit row. Shown to an admin only (the screen answers 403 to anyone else and shows nothing).
 */
export function CalendarSyncSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCalendarSyncAdmin();
  const setCfg = useSetCalendarSync();
  const setApp = useSetCalendarSyncApp();
  const testApp = useTestCalendarSyncApp();
  const clearApp = useClearCalendarSyncApp();
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [poll, setPoll] = useState(15);
  const [push, setPush] = useState(true);
  const [pull, setPull] = useState(true);
  const [days, setDays] = useState(60);
  const [meetings, setMeetings] = useState(true);
  const [invitees, setInvitees] = useState(true);
  const [reminder, setReminder] = useState(15);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const s = q.data;
  if (!s) return null;
  const close = () => setDlg(null);
  const done = () => { toast(t('settings.audited')); close(); };
  const openCfg = () => { setEnabled(s.enabled); setPoll(s.poll_minutes); setPush(s.push); setPull(s.pull); setDays(s.pull_days); setMeetings(s.meetings); setInvitees(s.invitees); setReminder(s.reminder_minutes); setDlg({ t: 'cfg' }); };
  const openApp = (provider: CalProvider) => { setClientId(s.apps.find((a) => a.provider === provider)?.client_id ?? ''); setSecret(''); setDlg({ t: 'app', provider }); };
  const badPoll = !Number.isInteger(poll) || poll < 5 || poll > 1440 || !Number.isInteger(days) || days < 1 || days > 365 || !Number.isInteger(reminder) || reminder < -1 || reminder > 10080;
  return (
    <section className="card space-y-3 p-4" data-testid="calsync-settings">
      <h2 className="font-bold">{t('calSync.title')}</h2>
      <p className="text-sm text-mute">{t('calSync.note')}</p>
      <p className="text-sm" data-testid="calsync-state">{s.enabled ? t('calSync.on') : t('calSync.off')}</p>
      {s.locked && <p className="text-xs text-danger" data-testid="calsync-locked">{t('calSync.locked')}</p>}
      <p className="text-xs text-mute" data-testid="calsync-values">{t('calSync.values', { poll: s.poll_minutes, days: s.pull_days })} {s.push ? t('calSync.push_on') : t('calSync.push_off')} {s.pull ? t('calSync.pull_on') : t('calSync.pull_off')} {s.meetings ? t('calSync.meetings_on') : t('calSync.meetings_off')} {s.reminder_minutes < 0 ? t('calSync.reminder_off') : t('calSync.reminder_value', { minutes: s.reminder_minutes })}</p>
      <button className="btn btn-accent" data-testid="calsync-edit" onClick={openCfg}>{t('calSync.edit')}</button>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('calSync.apps')}</h3>
        <p className="text-xs text-mute">{t('calSync.apps_note')}</p>
        {s.redirect_uri
          ? <p className="text-xs">{t('calSync.redirect')} <bdi dir="ltr" className="mono" data-testid="calsync-redirect">{s.redirect_uri}</bdi></p>
          : <p className="text-xs text-danger" data-testid="calsync-no-base">{t('calSync.no_base')}</p>}
        <ul className="space-y-1">
          {PROVIDERS.map((p) => {
            const a = s.apps.find((x) => x.provider === p);
            return (
              <li key={p} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`calsync-app-${p}`}>
                <span className="font-semibold">{t(`calSync.p_${p}`)}</span>
                <span className="text-xs text-mute">{a?.configured ? t('calSync.configured') : t('calSync.not_configured')}</span>
                {a?.client_id && <bdi dir="ltr" className="mono text-xs">{a.client_id}</bdi>}
                <button className="btn" data-testid={`calsync-app-edit-${p}`} onClick={() => openApp(p)}>{t('calSync.set_client')}</button>
                <button className="btn" data-testid={`calsync-app-test-${p}`} disabled={testApp.isPending}
                  onClick={() => testApp.mutate(p, { onSuccess: (r) => setTestResult((x) => ({ ...x, [p]: r.ok ? t('calSync.test_ok') : t('calSync.test_failed', { code: r.code ?? '' }) })), onError: () => setTestResult((x) => ({ ...x, [p]: t('calSync.test_failed', { code: '' }) })) })}>{t('calSync.test')}</button>
                {a?.configured && <button className="btn" data-testid={`calsync-app-clear-${p}`} disabled={clearApp.isPending}
                  onClick={() => clearApp.mutate({ provider: p, reason: 'Clear the provider client' })}>{t('calSync.clear_client')}</button>}
                {testResult[p] && <span className="text-xs" data-testid={`calsync-app-test-result-${p}`}>{testResult[p]}</span>}
              </li>
            );
          })}
        </ul>
      </div>
      {dlg?.t === 'cfg' && (
        <FormDialog open onClose={close} testid="calsync-cfg-dialog" title={t('calSync.edit')} busy={setCfg.isPending} disabled={badPoll} error={setCfg.isError ? errText(setCfg.error, t) : null}
          onSubmit={(reason) => setCfg.mutate({ version: s.version, body: { enabled, poll_minutes: poll, push, pull, pull_days: days, meetings, invitees, reminder_minutes: reminder, reason } }, { onSuccess: done })}>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="calsync-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{t('calSync.enabled')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="calsync-push" checked={push} onChange={(e) => setPush(e.target.checked)} />{t('calSync.push')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="calsync-pull" checked={pull} onChange={(e) => setPull(e.target.checked)} />{t('calSync.pull')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="calsync-meetings" checked={meetings} onChange={(e) => setMeetings(e.target.checked)} />{t('calSync.meetings')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="calsync-invitees" checked={invitees} onChange={(e) => setInvitees(e.target.checked)} />{t('calSync.invitees')}</label>
          <label className="block text-sm font-semibold">{t('calSync.reminder')}<input type="number" min={-1} max={10080} className="input mt-1 font-normal" data-testid="calsync-reminder" value={reminder} onChange={(e) => setReminder(Number(e.target.value))} /></label>
          <label className="block text-sm font-semibold">{t('calSync.poll')}<input type="number" min={5} max={1440} className="input mt-1 font-normal" data-testid="calsync-poll" value={poll} onChange={(e) => setPoll(Number(e.target.value))} /></label>
          <label className="block text-sm font-semibold">{t('calSync.days')}<input type="number" min={1} max={365} className="input mt-1 font-normal" data-testid="calsync-days" value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
          {badPoll && <p role="alert" className="text-xs text-danger">{t('calSync.range')}</p>}
        </FormDialog>
      )}
      {dlg?.t === 'app' && (
        <FormDialog open onClose={close} testid="calsync-app-dialog" title={`${t('calSync.set_client')}: ${t(`calSync.p_${dlg.provider}`)}`} busy={setApp.isPending} disabled={clientId.trim().length < 3 || secret.length < 3}
          error={setApp.isError ? errText(setApp.error, t) : null}
          onSubmit={(reason) => setApp.mutate({ provider: dlg.provider, body: { client_id: clientId.trim(), client_secret: secret, reason } }, { onSuccess: () => { setSecret(''); done(); } })}>
          <label className="block text-sm font-semibold">{t('calSync.client_id')}<input dir="ltr" className="input mt-1 font-normal" data-testid="calsync-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('calSync.client_secret')}<input type="password" autoComplete="off" dir="ltr" className="input mt-1 font-normal" data-testid="calsync-client-secret" value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
          <p className="text-xs text-mute">{t('calSync.secret_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
