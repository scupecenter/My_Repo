import { useTranslation } from 'react-i18next';
import { useMailStatus } from '@/api/logs';
import {
  mailProviderCard,
  type MailProviderCard, type MailProviderKey, type MailProviderStatus,
} from '../../../connectmobile/src/mail-provider';

/**
 * Connect Mobile mail-provider surface (package 7), rendered by the
 * Capacitor app inside Email channel settings: provider, state and 24h
 * counts only, shaped by the mobile card model from the same status read
 * the settings page uses. No key, webhook secret or recipient is shown.
 */
export function MailProviderMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const q = useMailStatus();
  const raw = (q.data ?? null) as (Partial<MailProviderStatus> & { provider?: MailProviderKey }) | null;
  const card: MailProviderCard = mailProviderCard(raw);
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
