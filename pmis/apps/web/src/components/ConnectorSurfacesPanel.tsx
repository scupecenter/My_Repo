import { useTranslation } from 'react-i18next';
import { useM365MobileSummary, useM365ReportCenter } from '@/api/m365Files';
import { useOutboundMobileSummary, useOutboundReportCenter } from '@/api/outbound';

/** Point 9 (packages 15/16): SharePoint/OneDrive + WhatsApp/Telegram/SMS totals and sanitized log. Read only, no secrets. */
export function ConnectorReportPanel() {
  const { t } = useTranslation();
  const sp = useM365ReportCenter('sharepoint');
  const od = useM365ReportCenter('onedrive');
  const ob = useOutboundReportCenter();
  if (!sp.data && !od.data && !ob.data) return null;
  return (
    <section className="card space-y-2 p-4" data-testid="connector-report-panel">
      <h2 className="font-bold">{t('connectorSurfaces.report_title')}</h2>
      {[sp.data, od.data].filter(Boolean).map((r) => (
        <p key={r!.connector} className="text-sm" data-testid={`connector-report-${r!.connector}`}>
          {r!.connector}: {t('connectorSurfaces.events')} {r!.totals.events} · {t('connectorSurfaces.ok')} {r!.totals.ok} · {t('connectorSurfaces.failed')} {r!.totals.failed} · {t('connectorSurfaces.links')} {r!.totals.links}
          {r!.by_operation.length ? ` · ${r!.by_operation.map((x) => `${x.key} ${x.count}`).join(', ')}` : ''}
        </p>
      ))}
      {ob.data && (
        <p className="text-sm" data-testid="connector-report-outbound">
          WhatsApp/Telegram/SMS: {t('connectorSurfaces.deliveries')} {ob.data.totals.deliveries} · {t('connectorSurfaces.sent')} {ob.data.totals.sent} · {t('connectorSurfaces.dead')} {ob.data.totals.dead} · {t('connectorSurfaces.queued')} {ob.data.totals.queued}
          {ob.data.by_channel.length ? ` · ${ob.data.by_channel.map((x) => `${x.key} ${x.count}`).join(', ')}` : ''}
        </p>
      )}
      {!!ob.data?.recent.length && (
        <ul className="text-xs text-mute" data-testid="connector-report-recent">
          {ob.data.recent.slice(0, 5).map((d) => <li key={d.id ?? ''}>{d.channel} · {d.event} · {d.status} · {d.created_at}</li>)}
        </ul>
      )}
    </section>
  );
}

/** Point 9 Mobile surface: compact read-only connector state for the mobile companion. */
export function ConnectorMobilePanel() {
  const { t } = useTranslation();
  const sp = useM365MobileSummary('sharepoint');
  const od = useM365MobileSummary('onedrive');
  const ob = useOutboundMobileSummary();
  if (!sp.data && !od.data && !ob.data) return null;
  return (
    <section className="card mb-3 space-y-1 p-3 md:hidden" data-testid="connector-mobile-panel">
      <h2 className="text-sm font-bold">{t('connectorSurfaces.mobile_title')}</h2>
      {[sp.data, od.data].filter(Boolean).map((m) => (
        <p key={m!.connector} className="text-xs">{m!.connector}: {m!.enabled ? t('connectorSurfaces.on') : t('connectorSurfaces.off')} · {t('connectorSurfaces.events')} {m!.events_total} · {t('connectorSurfaces.links')} {m!.links_total}</p>
      ))}
      {ob.data && <p className="text-xs">WhatsApp/Telegram/SMS: {ob.data.channels_enabled}/{ob.data.channels_total} · {t('connectorSurfaces.queued')} {ob.data.queued} · {t('connectorSurfaces.sent')} {ob.data.sent_24h}</p>}
    </section>
  );
}
