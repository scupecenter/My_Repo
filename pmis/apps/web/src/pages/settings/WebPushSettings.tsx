import { useTranslation } from 'react-i18next';
import { useAdminPushProviders, useAdminWebPush } from '@/api/push';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Alerts > Web push (item 13, contract 0.15.105), System Admin, read only. Says plainly whether Web Push is on. It is on only when the server
 * has its VAPID keys in the environment (the app never creates or stores keys); nothing is set from this screen. 0.15.9471 (AUTO-ACT) adds the
 * registration status of the Firebase and Supabase projects the delivery builds on; the credentials are entered on the server later.
 */
export function WebPushSettings() {
  const { t, i18n } = useTranslation();
  const q = useAdminWebPush();
  const prov = useAdminPushProviders();
  if (!q.data) return <QueryFallback queries={[q]} />;
  const d = q.data;
  const p = prov.data;
  const card = (key: string, on: boolean, what: string | null) => (
    <div className={`card p-3 ${on ? '' : 'border-warn'}`} data-testid={`wps-prov-${key}`}>
      <dt className="text-sm text-mute">{t(`wps.prov_${key}`)}</dt>
      <dd className="text-sm font-semibold">{t(on ? 'wps.prov_on' : 'wps.prov_off')}</dd>
      {what && <dd className="mono text-xs text-mute" dir="ltr">{what}</dd>}
    </div>
  );
  return (
    <div className="space-y-4" data-testid="settings-web-push">
      <div><h2 className="font-bold">{t('wps.title')}</h2><p className="text-sm text-mute">{t('wps.note')}</p></div>
      <p className={`card max-w-xl p-3 text-sm ${d.enabled ? '' : 'border-warn'}`} data-testid={d.enabled ? 'wps-on' : 'wps-off'}>{d.enabled ? t('wps.on') : t('wps.off')}</p>
      <dl className="grid max-w-xl grid-cols-2 gap-2">
        <div className="card p-3" data-testid="wps-browsers"><dt className="text-sm text-mute">{t('wps.browsers')}</dt><dd className="text-xl font-bold">{d.subscriptions}</dd></div>
        <div className="card p-3" data-testid="wps-people"><dt className="text-sm text-mute">{t('wps.people')}</dt><dd className="text-xl font-bold">{d.users}</dd></div>
      </dl>
      <p className="text-sm text-mute">{d.last_pushed_at ? t('wps.last', { at: new Date(d.last_pushed_at).toLocaleString(i18n.language) }) : t('wps.never')}</p>
      <section className="space-y-2" data-testid="wps-providers">
        <h3 className="font-semibold">{t('wps.prov_title')}</h3>
        <p className="text-xs text-mute">{t('wps.prov_note')}</p>
        {prov.isError ? <p role="alert" className="text-sm text-lateInk" data-testid="wps-prov-error">{errText(prov.error, t)}</p> : !p ? null : (
          <dl className="grid max-w-xl gap-2 sm:grid-cols-3">
            {card('webpush', p.webpush.enabled, null)}
            {card('firebase', p.firebase.registered, p.firebase.project_id)}
            {card('supabase', p.supabase.registered, p.supabase.url)}
          </dl>
        )}
      </section>
    </div>
  );
}
