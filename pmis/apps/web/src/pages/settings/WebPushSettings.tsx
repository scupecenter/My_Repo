import { useState } from 'react';

import { useTranslation } from 'react-i18next';
import { useAdminPushSubscriptions, useAdminWebPush, usePushSubscriptionAction } from '@/api/push';
import { useSaveTransportSetting, useTransportSetting } from '@/api/transportSettings';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Alerts > Web push (item 13, contract 0.15.105), System Admin. Says plainly whether Web Push is on. It is on only when the server
 * has its VAPID keys in the environment. Migrations 9623/12225 add the COMPLETE dormant VAPID settings surface
 * below — public key, private key (sealed write-only in the dormant store), subject — all present and OFF.
 * Nothing is activated here: web push stays dormant until the activation gate is lifted.
 */

/** Point 23: subscription management — masked list, test push, audited remove. */
function PushSubscriptionsPanel() {
  const { t, i18n } = useTranslation();
  const subs = useAdminPushSubscriptions();
  const act = usePushSubscriptionAction();
  const toast = useToast();
  const [removeReason, setRemoveReason] = useState('');
  if (!subs.data) return null;
  const items = subs.data.items;
  const run = (body: { action: 'test' | 'remove'; id?: string; reason?: string }) =>
    act.mutate(body, {
      onSuccess: (r) => toast(r.action === 'test'
        ? t('wps.subs_sent', { sent: r.sent ?? 0, targets: r.targets ?? 0 })
        : t('wps.subs_removed')),
      onError: (err) => toast(errText(err, t)),
    });
  return (
    <fieldset className="card max-w-xl space-y-2 p-4" data-testid="wps-subscriptions">
      <legend className="px-1 text-sm font-semibold">{t('wps.subs_title')}</legend>
      <p className="text-xs text-mute">{t('wps.subs_note')}</p>
      <button className="btn" data-testid="wps-test-mine" disabled={act.isPending}
        onClick={() => run({ action: 'test' })}>{t('wps.subs_test_mine')}</button>
      {items.length === 0 && <p className="text-sm text-mute" data-testid="wps-subs-empty">{t('wps.subs_empty')}</p>}
      <ul className="space-y-1">
        {items.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`wps-sub-${s.id}`}>
            <span className="font-medium">{s.user_name}</span>
            <span className="mono text-xs text-mute" dir="ltr">{s.endpoint_host}</span>
            <span className="text-xs text-mute">{s.last_pushed_at ? new Date(s.last_pushed_at).toLocaleString(i18n.language) : t('wps.never')}</span>
            {s.failed_count > 0 && <span className="text-xs text-danger">{t('wps.subs_failed_count', { n: s.failed_count })}</span>}
            <button className="btn" data-testid={`wps-sub-test-${s.id}`} disabled={act.isPending}
              onClick={() => run({ action: 'test', id: s.id })}>{t('wps.subs_test_one')}</button>
            <button className="btn" data-testid={`wps-sub-remove-${s.id}`}
              disabled={act.isPending || removeReason.trim().length < 3}
              onClick={() => run({ action: 'remove', id: s.id, reason: removeReason.trim() })}>{t('wps.subs_remove')}</button>
          </li>
        ))}
      </ul>
      <label className="block text-sm">{t('wps.subs_remove_reason')}
        <input className="input mt-1 w-full" data-testid="wps-sub-remove-reason" value={removeReason} maxLength={500}
          onChange={(e) => setRemoveReason(e.target.value)} />
      </label>
    </fieldset>
  );
}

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
  const [generate, setGenerate] = useState(false);
  const [seeded, setSeeded] = useState(false);
  // Seed the form once from the stored values: adjusting state during render is the
  // React-recommended alternative to an effect for this.
  if (!seeded && stored.data && Object.keys(stored.data.config).length > 0) {
    setSeeded(true);
    setPublicKey(String(stored.data.config.public_key ?? ''));
    setSubject(String(stored.data.config.subject ?? ''));
    setEnabled(stored.data.enabled);
  }
  if (!q.data) return <QueryFallback queries={[q]} />;
  const d = q.data;
  const errs: Record<string, string> = {};
  if (!generate && !/^[A-Za-z0-9_-]{80,100}$/.test(publicKey.trim())) errs.publicKey = 'wps.err_public_key';
  if (privateKey.trim() && !/^[A-Za-z0-9_-]{40,50}$/.test(privateKey.trim())) errs.privateKey = 'wps.err_private_key';
  if (!generate && !privateKey.trim() && !stored.data?.has_secret) errs.privateKey = 'wps.err_private_key';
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
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="wps-generate" checked={generate} onChange={(e) => setGenerate(e.target.checked)} />
          {t('wps.generate')}
        </label>
        <p className="text-xs text-mute">{t('wps.generate_note')}</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="wps-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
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
              ...(!generate && privateKey.trim() ? { secret: privateKey.trim() } : {}),
              config: generate
                ? { subject: subject.trim(), generate_vapid: true }
                : { public_key: publicKey.trim(), subject: subject.trim() } },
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
      <PushSubscriptionsPanel />
    </div>
  );
}
