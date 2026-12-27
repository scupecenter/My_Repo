import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  CONNECTOR_MOBILE_ROUTE, CONNECTOR_RELATIONS_ROUTE, CONNECTOR_REPORT_ROUTE,
  connectorMobileHealth,
  type ConnectorMobileSummary, type ConnectorTabSummary,
} from '../../../connectmobile/src/connector-framework';

/**
 * Connect Mobile connector-framework surface, rendered by the Capacitor
 * app (this web app packaged for iOS/Android) inside Integration
 * Framework settings: per-tab counts and health from the mobile summary
 * door, with the Report Center and relations doors read on demand.
 * No secret, config or credential ever reaches the phone.
 */
function TabRow({ tab, ar }: { tab: ConnectorTabSummary; ar: boolean }) {
  return (
    <li className="flex flex-wrap gap-2 text-sm" data-testid={`connector-mobile-tab-${tab.key}`}>
      <span className="font-semibold">{ar ? tab.label_ar : tab.label_en}</span>
      <span className="text-mute">
        {tab.configured}/{tab.connectors} · {tab.enabled} {ar ? 'مفعّل' : 'enabled'}
        {tab.failing > 0 && <> · <span className="text-danger">{tab.failing} {ar ? 'فاشل' : 'failing'}</span></>}
      </span>
    </li>
  );
}

export function ConnectorMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const [extra, setExtra] = useState<string | null>(null);
  const q = useQuery<ConnectorMobileSummary>({
    queryKey: ['connector-mobile-summary'],
    queryFn: () => api.get<ConnectorMobileSummary>(CONNECTOR_MOBILE_ROUTE),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const summary = q.data;
  const health = summary ? connectorMobileHealth(summary) : null;

  const readDoor = async (route: string, label: string) => {
    const data = await api.get<Record<string, unknown>>(route);
    const rows = Array.isArray(data.rows) ? data.rows.length
      : Array.isArray(data.items) ? data.items.length
        : Array.isArray(data.relations) ? data.relations.length : null;
    setExtra(rows === null ? label : `${label}: ${rows}`);
  };

  return (
    <section className="mt-3 space-y-2 rounded border border-border p-3" data-testid="connector-mobile-panel">
      <h3 className="font-semibold">{ar ? 'الموصلات على الهاتف' : 'Connectors on mobile'}</h3>
      {q.isError && (
        <p role="alert" className="text-sm text-danger">
          {ar ? 'تعذّرت قراءة ملخص الموصلات.' : 'The connector summary could not be read.'}
        </p>
      )}
      {summary && health && (
        <>
          <p className="text-sm text-mute">
            {summary.totals.configured}/{summary.totals.connectors} · {summary.totals.enabled}{' '}
            {ar ? 'مفعّل' : 'enabled'} ·{' '}
            <span className={health.healthy ? 'text-mute' : 'text-danger'}>
              {health.healthy
                ? (ar ? 'سليم' : 'Healthy')
                : `${health.failing} ${ar ? 'فاشل' : 'failing'}`}
            </span>
          </p>
          <ul className="space-y-1">
            {summary.tabs.map((tab) => <TabRow key={tab.key} tab={tab} ar={ar} />)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="connector-mobile-report"
              onClick={() => void readDoor(CONNECTOR_REPORT_ROUTE, ar ? 'تقرير الموصلات' : 'Connector report')}>
              {ar ? 'تقرير الموصلات' : 'Connector report'}
            </button>
            <button type="button" className="btn" data-testid="connector-mobile-relations"
              onClick={() => void readDoor(CONNECTOR_RELATIONS_ROUTE, ar ? 'علاقات الموصلات' : 'Connector relations')}>
              {ar ? 'علاقات الموصلات' : 'Connector relations'}
            </button>
          </div>
          {extra && <p className="text-sm text-mute" role="status">{extra}</p>}
        </>
      )}
    </section>
  );
}
