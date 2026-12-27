import { useState } from 'react';

import { useTranslation } from 'react-i18next';
import { useAdminWebPush, useDeletePushSubscription, useDeleteVapid, useGenerateVapid, usePushSubscriptions, useTestPush, useTestVapidConnection } from '@/api/push';
import { VapidKeyGenerator } from './VapidKeyGenerator';
import { PushProvidersSettings } from './PushProvidersSettings';
import { useSaveTransportSetting, useTransportSetting } from '@/api/transportSettings';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Alerts > Web push (packages 8/23/60), System Admin. VAPID keys are entered
 * here or generated in the browser/server, sealed write-only, OFF by default, with no
 * environment fallback. Save off, run Test Connection on the exact saved configuration
 * (fingerprint gate), then switch on and save. Expo/OneSignal providers follow below;
 * FCM/APNs stay in Connect Mobile settings.
 */
export function WebPushSettings() {
  const { t, i18n } = useTranslation();
  const q = useAdminWebPush();
  const stored = useTransportSetting('vapid');
  const saveStored = useSaveTransportSetting('vapid');
  const toast = useToast();
  const generate = useGenerateVapid(); const deleteVapid = useDeleteVapid(); const testPush = useTestPush(); const testConnection = useTestVapidConnection();
  const subs = usePushSubscriptions(); const removeSub = useDeletePushSubscription();
  const [senderName, setSenderName] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [publicKey, setPublicKey] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [subject, setSubject] = useState('');
  const [checked, setChecked] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [reason, setReason] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [seeded, setSeeded] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [enabledTouched, setEnabledTouched] = useState(false);
  // Seed the form once from the stored values: adjusting state during render is the
  // React-recommended alternative to an effect for this.
  if (!seeded && stored.data && Object.keys(stored.data.config).length > 0) {
    setSeeded(true);
    if (!generated) setPublicKey(String(stored.data.config.public_key ?? ''));
    setSubject((v) => v || String(stored.data.config.subject ?? ''));
    if (!enabledTouched) setEnabled(stored.data.enabled);
  }
  if (!q.data) return <QueryFallback queries={[q]} />;
  const d = q.data;
  const errs: Record<string, string> = {};
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(publicKey.trim())) errs.publicKey = 'wps.err_public_key';
  if (privateKey.trim() && !/^[A-Za-z0-9_-]{40,50}$/.test(privateKey.trim())) errs.privateKey = 'wps.err_private_key';
  if (!privateKey.trim() && !stored.data?.has_secret) errs.privateKey = 'wps.err_private_key';
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject.trim())) errs.subject = 'wps.err_subject';
  const bad = Object.keys(errs).length > 0;
  return (
    <div className="space-y-4" data-testid="settings-web-push">
      <div><h2 className="font-bold">{t('wps.title')}</h2><p className="text-sm text-mute">{t('wps.note')}</p></div>
      <VapidKeyGenerator disabled={!stored.data} hasExisting={Boolean(stored.data?.has_secret || (publicKey && !generated))} onGenerated={(pair) => { setGenerated(true); setPublicKey(pair.publicKey); setPrivateKey(pair.privateKey); setChecked(false); setClearSecret(false); }} />
      <p className={`card max-w-xl p-3 text-sm ${d.enabled ? '' : 'border-warn'}`} data-testid={d.enabled ? 'wps-on' : 'wps-off'}>{d.enabled ? t('wps.on') : t('wps.off')}</p>
      <dl className="grid max-w-xl grid-cols-2 gap-2">
        <div className="card p-3" data-testid="wps-browsers"><dt className="text-sm text-mute">{t('wps.browsers')}</dt><dd className="text-xl font-bold">{d.subscriptions}</dd></div>
        <div className="card p-3" data-testid="wps-people"><dt className="text-sm text-mute">{t('wps.people')}</dt><dd className="text-xl font-bold">{d.users}</dd></div>
      </dl>
      <p className="text-sm text-mute">{d.last_pushed_at ? t('wps.last', { at: new Date(d.last_pushed_at).toLocaleString(i18n.language) }) : t('wps.never')}</p>
      <fieldset className="card max-w-xl space-y-2 p-4" data-testid="wps-vapid">
        <legend className="px-1 text-sm font-semibold">{t('wps.vapid_title')}</legend>
        <p className="text-xs text-mute">{t('wps.vapid_note')}</p>
        <label className="block text-sm">{t('wps.public_key')}
          <input className="input mt-1 w-full" dir="ltr" data-testid="wps-public-key" value={publicKey} maxLength={100} autoComplete="off" onChange={(e) => { setPublicKey(e.target.value); setChecked(false); }} />
          {errs.publicKey && <span className="text-xs text-danger">{t(errs.publicKey)}</span>}
        </label>
        <label className="block text-sm">{t('wps.private_key')}
          <input className="input mt-1 w-full" dir="ltr" type="password" data-testid="wps-private-key" value={privateKey} maxLength={50} autoComplete="new-password" onChange={(e) => { setPrivateKey(e.target.value); setChecked(false); }} />
          <span className="text-xs text-mute">{t('wps.private_key_hint')}</span>
          {errs.privateKey && <span className="block text-xs text-danger">{t(errs.privateKey)}</span>}
        </label>
        <label className="block text-sm">{t('wps.subject')}
          <input className="input mt-1 w-full" dir="ltr" data-testid="wps-subject" value={subject} maxLength={320} placeholder="mailto:admin@example.com" onChange={(e) => { setSubject(e.target.value); setChecked(false); }} />
          {errs.subject && <span className="text-xs text-danger">{t(errs.subject)}</span>}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="wps-enabled" checked={enabled} onChange={(e) => { setEnabledTouched(true); setEnabled(e.target.checked); }} />
          {t('wps.enabled')}
        </label>
        {stored.data?.has_secret && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="wps-clear-secret" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
            {t('wps.clear_secret')}
          </label>
        )}
        <label className="block text-sm">{t('wps.reason')}
          <input className="input mt-1 w-full" data-testid="wps-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button className="btn" data-testid="wps-check" disabled={bad || reason.trim().length < 3 || saveStored.isPending}
          onClick={() => saveStored.mutate(
            { enabled, reason: reason.trim(), version: stored.data?.version, clear_secret: clearSecret,
              ...(privateKey.trim() ? { secret: privateKey.trim() } : {}),
              config: { public_key: publicKey.trim(), subject: subject.trim() } },
            { onSuccess: () => { setChecked(true); setPrivateKey(''); toast(t('wps.saved')); },
              onError: (err) => toast(errText(err, t)) })}>{t('wps.save')}</button>
        <button className="btn" data-testid="wps-test-connection" disabled={reason.trim().length < 3 || testConnection.isPending}
          onClick={() => testConnection.mutate({ reason: reason.trim() },
            { onSuccess: (r) => toast(r.ok ? t('wps.test_connection_ok') : t('wps.test_connection_fail')),
              onError: (err) => toast(errText(err, t)) })}>{t('wps.test_connection')}</button>
        <button className="btn" data-testid="wps-delete" disabled={reason.trim().length < 3 || deleteVapid.isPending}
          onClick={() => deleteVapid.mutate({ reason: reason.trim() },
            { onSuccess: () => { setPublicKey(''); setPrivateKey(''); setSubject(''); setEnabled(false); setClearSecret(false); toast(t('wps.deleted')); },
              onError: (err) => toast(errText(err, t)) })}>{t('wps.delete')}</button>
        {saveStored.isError && <p className="text-xs text-danger" data-testid="wps-save-error">{errText(saveStored.error, t)}</p>}
        {checked && (
          <div className="text-sm" data-testid="wps-checked">
            <p className="font-semibold">{t('wps.checked_ok')}</p>
            <p className="text-xs text-mute">{t('wps.activation')}</p>
          </div>
        )}
      </fieldset>
      <fieldset className="card max-w-xl space-y-2 p-4" data-testid="wps-generate">
        <p className="text-xs text-mute">{t('wps.generate_note')}</p>
        <label className="block text-sm">{t('wps.sender_name')}
          <input className="input mt-1 w-full" data-testid="wps-sender-name" value={senderName} maxLength={200}
            onChange={(e) => setSenderName(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-accent" data-testid="wps-generate-btn"
            disabled={!/^mailto:[^\s@]+@[^\s@]+$/.test(subject.trim()) || reason.trim().length < 3 || generate.isPending}
            onClick={() => generate.mutate(
              { subject: subject.trim(), sender_name: senderName.trim() || undefined,
                reason: reason.trim(), version: stored.data?.version },
              { onSuccess: (r) => { setPublicKey(r.public_key); setEnabled(true); toast(t('wps.saved')); },
                onError: (err) => toast(errText(err, t)) })}>{t('wps.generate')}</button>
          <button className="btn" data-testid="wps-test-btn" disabled={testPush.isPending}
            onClick={() => testPush.mutate(undefined,
              { onSuccess: (r) => setTestResult(t('wps.test_result', r)),
                onError: (err) => toast(errText(err, t)) })}>{t('wps.test_send')}</button>
        </div>
        {testResult && <p className="text-sm" data-testid="wps-test-result">{testResult}</p>}
      </fieldset>
      <fieldset className="card max-w-xl space-y-2 p-4" data-testid="wps-subscriptions">
        <legend className="px-1 text-sm font-semibold">{t('wps.subscriptions_title')}</legend>
        <p className="text-xs text-mute">{t('wps.subscriptions_note')}</p>
        <ul className="space-y-1 text-sm">
          {(subs.data?.items ?? []).map((sub) => (
            <li key={sub.id} className="flex flex-wrap items-center gap-2" data-testid={`wps-sub-${sub.id}`}>
              <span className="min-w-0 flex-1 truncate">{sub.user_name} · <span dir="ltr">{sub.endpoint_host}</span>
                {sub.failed_count > 0 ? ` · ${t('wps.sub_failed', { count: sub.failed_count })}` : ''}</span>
              <button className="btn-ghost text-sm text-danger" data-testid={`wps-sub-remove-${sub.id}`}
                disabled={reason.trim().length < 3 || removeSub.isPending}
                onClick={() => removeSub.mutate({ id: sub.id, reason: reason.trim() },
                  { onError: (err) => toast(errText(err, t)) })}>{t('wps.sub_remove')}</button>
            </li>
          ))}
        </ul>
      </fieldset>
      <PushProvidersSettings />
    </div>
  );
}
