import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAdminWebPush } from '@/api/push';
import { useSaveTransportSetting, useTransportSetting } from '@/api/transportSettings';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';

import { VapidKeyGenerator } from './VapidKeyGenerator';
import { PushProvidersSettings } from './PushProvidersSettings';

/**
 * Settings > Alerts > Web push (item 13, contract 0.15.105), System Admin. The VAPID public/private keys and
 * subject are entered here (private key sealed write-only), or generated in the admin's browser below, which
 * fills the public/private fields; switching them on and saving activates web push at once (migrations
 * 12225/12412), with no server file and no restart. OFF by default.
 */
export function WebPushSettings() {
  const { t, i18n } = useTranslation();
  const q = useAdminWebPush();
  const stored = useTransportSetting('vapid');
  const saveStored = useSaveTransportSetting('vapid');
  const toast = useToast();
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
    // A pair generated before the stored values arrive must not be split by seeding:
    // the stored public key never overwrites the generated one, and a subject or
    // switch the admin already set is kept.
    if (!generated) setPublicKey(String(stored.data.config.public_key ?? ''));
    setSubject((s) => s || String(stored.data.config.subject ?? ''));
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
      {/* Disabled until the stored settings arrive: before that, hasExisting is unknown,
          so generating could replace stored keys without the replacement confirmation. */}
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
        {saveStored.isError && <p className="text-xs text-danger" data-testid="wps-save-error">{errText(saveStored.error, t)}</p>}
        {checked && (
          <div className="text-sm" data-testid="wps-checked">
            <p className="font-semibold">{t('wps.checked_ok')}</p>
            <p className="text-xs text-mute">{t('wps.activation')}</p>
          </div>
        )}
      </fieldset>
      <PushProvidersSettings />
    </div>
  );
}
