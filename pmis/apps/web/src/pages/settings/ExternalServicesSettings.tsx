import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSettingsRegistry } from '@/api/settingsRegistry';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Data > External services: ONE clear bilingual checklist of every external service
 * the system can use (mail/SMTP, push/VAPID, calls/LiveKit, mobile FCM/APNs and store accounts,
 * AI provider or local model, SSO identity provider). Each row shows whether related settings
 * keys are registered and links to the one settings door that owns it. Everything is off by
 * default and admin-entered; secrets stay write-only in their own doors, never shown here.
 */
const SERVICES = [
  { key: 'mail', to: '/admin/settings/mail/module', match: ['mail', 'smtp'] },
  { key: 'push', to: '/admin/settings/alerts/push', match: ['push', 'vapid'] },
  { key: 'calls', to: '/admin/settings/alerts/orchestration', match: ['livekit', 'call'] },
  { key: 'mobile', to: '/admin/settings/screens/marketplace-approvals', match: ['mobile', 'fcm', 'apns'] },
  { key: 'ai', to: '/admin/settings/data/values', match: ['ai.', 'ai_'] },
  { key: 'sso', to: '/admin/settings/security/staff', match: ['sso', 'oidc', 'saml', 'scim'] },
] as const;

export function ExternalServicesSettings() {
  const { t } = useTranslation();
  const q = useSettingsRegistry();
  if (!q.data) return <QueryFallback queries={[q]} testid="external-services-loading" />;
  const items = q.data.items;
  return (
    <section className="card space-y-3 p-4" data-testid="page-external-services-settings">
      <div>
        <h2 className="font-bold">{t('externalServicesSet.title')}</h2>
        <p className="text-sm text-mute">{t('externalServicesSet.note')}</p>
        <p className="text-xs text-mute">{t('externalServicesSet.off_by_default')}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {SERVICES.map((s) => {
          const related = items.filter((i) => s.match.some((m) => i.key.toLowerCase().includes(m)));
          const on = related.filter((i) => i.kind === 'bool' && i.current_value === true).length;
          return (
            <div key={s.key} className="rounded border border-line p-3" data-testid={`external-service-${s.key}`}>
              <h3 className="font-semibold">{t(`externalServicesSet.${s.key}`)}</h3>
              <p className="text-sm text-mute">{t(`externalServicesSet.${s.key}_note`)}</p>
              <p className="text-sm" data-testid={`external-service-${s.key}-status`}>
                {related.length === 0 ? t('externalServicesSet.not_registered') : t('externalServicesSet.status', { keys: related.length, on })}
              </p>
              <Link className="btn mt-2 px-2 py-1 text-xs" to={s.to} data-testid={`external-service-${s.key}-open`}>{t('externalServicesSet.open_door')}</Link>
            </div>
          );
        })}
      </div>
    </section>
  );
}
