import { useTranslation } from 'react-i18next';
import { useOutbound, useOutboundChannels } from '@/api/outbound';
import {
  CONNECTOR_MOBILE_DEFAULTS, connectorMobileStatus,
  type ConnectorMobileState,
} from '../../../connectmobile/src/connector-status';

/**
 * Connect Mobile connector-status surface (packages 6 Custom / 9 Webhooks),
 * rendered by the Capacitor app inside Outbound settings: read-only ar/en
 * status shaped by the mobile model from the same outbound reads the
 * settings page uses. OFF by default; no secret or proof reaches the phone.
 */
export function ConnectorStatusMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const outbound = useOutbound();
  const channels = useOutboundChannels();
  const defaults: ConnectorMobileState[] = CONNECTOR_MOBILE_DEFAULTS;
  const customEnabled = (channels.data?.channels ?? [])
    .some((c) => c.provider === 'custom' && c.enabled);
  const webhooksEnabled = (outbound.data?.destinations ?? [])
    .some((d) => d.kind === 'webhook' && d.active && !d.archived_at);
  const rows = connectorMobileStatus(
    { custom: { enabled: customEnabled }, webhooks: { enabled: webhooksEnabled } },
    ar ? 'ar' : 'en',
  );
  return (
    <section className="space-y-1 rounded border border-line p-3" data-testid="connector-status-mobile-panel">
      <h3 className="text-sm font-semibold">{ar ? 'حالة الموصلات على الموبايل' : 'Connector status on mobile'}</h3>
      <ul className="space-y-0.5">
        {rows.map((row) => {
          const def = defaults.find((d) => d.key === row.key);
          return (
            <li key={row.key} className="text-sm" data-testid={`connector-status-mobile-${row.key}`}>
              {row.label}
              {' · '}
              <span dir="ltr">{def?.catalogId ?? row.catalogId}</span>
              {' · '}
              {row.enabled ? (ar ? 'مفعّل' : 'On') : (ar ? 'مطفأ' : 'Off')}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
