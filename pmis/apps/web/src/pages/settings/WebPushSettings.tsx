import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAdminWebPush } from '@/api/push';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Alerts > Web push (item 13, contract 0.15.105), System Admin. Says plainly whether Web Push is on. It is on only when the server
 * has its VAPID keys in the environment (the app never creates or stores keys). Migration 9623 adds the COMPLETE dormant VAPID settings surface
 * below — public key, private key (write-only), subject, with validation — all present and off until the admin enters the keys on the server.
 * Nothing is activated here: web push stays dormant until VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT exist.
 */
export function WebPushSettings() {
  const { t, i18n } = useTranslation();
  const q = useAdminWebPush();
  const [publicKey, setPublicKey] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [subject, setSubject] = useState('');
  const [checked, setChecked] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} />;
  const d = q.data;
  const errs: Record<string, string> = {};
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(publicKey.trim())) errs.publicKey = 'wps.err_public_key';
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(privateKey.trim())) errs.privateKey = 'wps.err_private_key';
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject.trim())) errs.subject = 'wps.err_subject';
  const bad = Object.keys(errs).length > 0;
  return (
    <div className="space-y-4" data-testid="settings-web-push">
      <div><h2 className="font-bold">{t('wps.title')}</h2><p className="text-sm text-mute">{t('wps.note')}</p></div>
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
        <button className="btn" data-testid="wps-check" disabled={bad} onClick={() => setChecked(true)}>{t('wps.check')}</button>
        {checked && !bad && (
          <div className="text-sm" data-testid="wps-checked">
            <p className="font-semibold">{t('wps.checked_ok')}</p>
            <p className="text-xs text-mute">{t('wps.activation')}</p>
            <ul className="mt-1 list-disc ps-5 text-xs text-mute">
              <li dir="ltr">VAPID_PUBLIC_KEY={publicKey.trim()}</li>
              <li>VAPID_PRIVATE_KEY=••••••••</li>
              <li dir="ltr">VAPID_SUBJECT={subject.trim()}</li>
            </ul>
          </div>
        )}
      </fieldset>
    </div>
  );
}
