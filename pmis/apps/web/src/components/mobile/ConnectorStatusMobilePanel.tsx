import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConnectMobileFeatures, resolveConnectMobileSettings } from '@/api/connectMobile';
import { useMe } from '@/api/hooks';
import { useOutbound, useOutboundCatalogue, useOutboundChannels } from '@/api/outbound';
import { deviceId } from '@/lib/mobile';
import { homeScreenFor } from '../../../../connectmobile/src/shell';

/**
 * Connect Mobile connector-status surface (packages 6 Custom / 9 Webhooks),
 * rendered by the Capacitor app inside Outbound settings: read-only ar/en
 * status rows come from the server catalogue read the settings page already
 * uses, and the mobile landing screen is decided by the shell contract
 * (homeScreenFor) from the live Connect Mobile settings, this device, the
 * signed-in user and the same outbound channel/destination states. OFF by
 * default; no secret or proof reaches the phone.
 */
export function ConnectorStatusMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const outbound = useOutbound();
  const channels = useOutboundChannels();
  const catalogue = useOutboundCatalogue();
  const features = useConnectMobileFeatures();
  const me = useMe(true);
  const [thisDeviceId, setThisDeviceId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void deviceId().then((id) => { if (live) setThisDeviceId(id); }).catch((err: unknown) => { console.warn('[p1] ConnectorStatusMobilePanel.tsx operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    return () => { live = false; };
  }, []);
  const customEnabled = (channels.data?.channels ?? [])
    .some((c) => c.provider === 'custom' && c.enabled);
  const webhooksEnabled = (outbound.data?.destinations ?? [])
    .some((d) => d.kind === 'webhook' && d.active && !d.archived_at);
  const rows = (ar ? catalogue.data?.mobile_status_ar : catalogue.data?.mobile_status) ?? [];
  const settings = features.data
    ? resolveConnectMobileSettings(features.data.settings ?? {
        enabled: features.data.enabled,
        installPrompt: features.data.install_prompt,
        distribution: {
          androidCapacitor: features.data.android_capacitor,
          iosCapacitor: features.data.ios_capacitor,
        },
      })
    : null;
  const landing = settings && thisDeviceId && me.data?.user.id
    ? homeScreenFor(
        { kind: 'active', deviceId: thisDeviceId, userId: me.data.user.id },
        settings,
        {
          states: {
            custom: { enabled: customEnabled },
            webhooks: { enabled: webhooksEnabled },
          },
          lang: ar ? 'ar' : 'en',
        },
      )
    : null;
  return (
    <section className="space-y-1 rounded border border-line p-3" data-testid="connector-status-mobile-panel">
      <h3 className="text-sm font-semibold">{ar ? 'حالة الموصلات على الموبايل' : 'Connector status on mobile'}</h3>
      <ul className="space-y-0.5">
        {rows.map((row) => (
          <li key={row.key} className="text-sm" data-testid={`connector-status-mobile-${row.key}`}>
            {row.label}
            {' · '}
            <span dir="ltr">{row.catalog_id}</span>
            {' · '}
            {row.enabled ? (ar ? 'مفعّل' : 'On') : (ar ? 'مطفأ' : 'Off')}
          </li>
        ))}
      </ul>
      {landing && (
        <p className="text-xs text-mute" data-testid="connector-status-mobile-landing">
          {ar ? 'شاشة البدء على الموبايل' : 'Mobile landing screen'}: {landing}
        </p>
      )}
    </section>
  );
}
