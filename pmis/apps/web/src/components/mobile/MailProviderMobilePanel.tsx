import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useMailStatus } from '@/api/logs';
import { mobileAdminGate } from '../../../connectmobile/src/surf-admin';

/**
 * Connect Mobile mail-provider surface (package 7), rendered by the
 * Capacitor app inside Email channel settings: provider, state and 24h
 * counts only, shaped inside the mobile admin gate from the same status
 * read the settings page uses and shown only when the signed-in user's
 * existing permissions pass the set_notification_policy gate. No key,
 * webhook secret or recipient is shown, and there is no path around the gate.
 */
export function MailProviderMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const q = useMailStatus();
  const me = useMe(true);
  const userPermissions = me.data?.is_system_admin
    ? ['connectmobile.admin.notifications.write']
    : (me.data?.effective?.grants ?? []).map((g) => `${g.module_key}.${g.action}`);
  const verdict = mobileAdminGate({
    action: 'set_notification_policy',
    userPermissions,
    confirmed: false,
    mailStatusRaw: q.data ?? null,
  });
  const card = verdict.allowed ? verdict.mailCard : null;
  if (!card) return null;
  return (
    <section className="space-y-1 rounded border border-line p-3" data-testid="mail-provider-mobile-panel">
      <h3 className="text-sm font-semibold">{ar ? 'مزود البريد على الموبايل' : 'Mail provider on mobile'}</h3>
      <p className="text-sm" data-testid="mail-provider-mobile-state">
        {ar ? card.provider_label_ar : card.provider_label_en}
        {' · '}
        {ar ? card.state_label_ar : card.state_label_en}
      </p>
      <p className="text-xs text-mute" data-testid="mail-provider-mobile-counts">
        {ar ? 'أُرسل خلال 24 ساعة' : 'Sent in 24h'}: {card.sent_24h}
        {' · '}
        {ar ? 'ميتة' : 'Dead'}: {card.dead_24h}
        {' · '}
        {ar ? 'مكبوتة' : 'Suppressed'}: {card.suppressed_24h}
      </p>
    </section>
  );
}
