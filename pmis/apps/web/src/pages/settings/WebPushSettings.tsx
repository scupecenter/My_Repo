import { useTranslation } from 'react-i18next';
import { useAdminWebPush } from '@/api/push';
import { QueryFallback } from '@/components/States';

import { VapidKeyGenerator } from './VapidKeyGenerator';

/**
 * Settings > Alerts > Web push (item 13, contract 0.15.105), System Admin. Says plainly whether Web Push is on. It is on only when the server
 * has its VAPID keys in the environment; nothing is set on the server from this screen. The admin can generate a fresh key pair here, in the
 * browser (VapidKeyGenerator) — the keys never leave this page and are never sent to or stored by the server — and place them in the server
 * environment file. Web push stays dormant until VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT exist there.
 */
export function WebPushSettings() {
  const { t, i18n } = useTranslation();
  const q = useAdminWebPush();
  if (!q.data) return <QueryFallback queries={[q]} />;
  const d = q.data;
  return (
    <div className="space-y-4" data-testid="settings-web-push">
      <div><h2 className="font-bold">{t('wps.title')}</h2><p className="text-sm text-mute">{t('wps.note')}</p></div>
      <VapidKeyGenerator />
      <p className={`card max-w-xl p-3 text-sm ${d.enabled ? '' : 'border-warn'}`} data-testid={d.enabled ? 'wps-on' : 'wps-off'}>{d.enabled ? t('wps.on') : t('wps.off')}</p>
      <dl className="grid max-w-xl grid-cols-2 gap-2">
        <div className="card p-3" data-testid="wps-browsers"><dt className="text-sm text-mute">{t('wps.browsers')}</dt><dd className="text-xl font-bold">{d.subscriptions}</dd></div>
        <div className="card p-3" data-testid="wps-people"><dt className="text-sm text-mute">{t('wps.people')}</dt><dd className="text-xl font-bold">{d.users}</dd></div>
      </dl>
      <p className="text-sm text-mute">{d.last_pushed_at ? t('wps.last', { at: new Date(d.last_pushed_at).toLocaleString(i18n.language) }) : t('wps.never')}</p>
    </div>
  );
}
