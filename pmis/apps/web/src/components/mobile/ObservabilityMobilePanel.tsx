import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  mobileObservabilitySummary, nextTracesCursor,
  type MobileObservabilitySummary, type MobileSloRow,
} from '../../../../connectmobile/src/observability';

/**
 * Connect Mobile OpenTelemetry / SLO surface, rendered by the Capacitor
 * app (this web app packaged for iOS/Android) inside the Automation
 * screen: status words and counts only from the observability read
 * model, shaped by the mobile surface; no endpoint, secret or span
 * body ever reaches the device summary. Traces page by the mobile
 * surface's cursor rule.
 */
function SloRow({ row }: { row: MobileSloRow }) {
  return (
    <li className="text-sm" data-testid={`observability-mobile-slo-${row.key}`}>
      <strong dir="ltr">{row.key}</strong> · {row.state}
      {row.targetPercent !== null && <> · {row.targetPercent}%</>}
      {row.value !== null && <> · {row.value}</>}
      {row.burnRateFast !== null && <> · {row.burnRateFast}</>}
      {row.burnRateSlow !== null && <> · {row.burnRateSlow}</>}
    </li>
  );
}

export function ObservabilityMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const [cursor, setCursor] = useState<string | null>(null);
  const [traceCount, setTraceCount] = useState<number | null>(null);
  const q = useQuery<MobileObservabilitySummary>({
    queryKey: ['observability-mobile-summary'],
    queryFn: async () => mobileObservabilitySummary(
      await api.get<unknown>('/settings/observability')),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const s = q.data;

  const loadTraces = async () => {
    const page = await api.get<Record<string, unknown>>(
      `/settings/observability/traces?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    const rows = Array.isArray(page.traces) ? page.traces.length
      : Array.isArray(page.items) ? page.items.length
        : Array.isArray(page.rows) ? page.rows.length : 0;
    setTraceCount((prev) => (prev ?? 0) + rows);
    setCursor(nextTracesCursor(page));
  };

  return (
    <div className="space-y-2 rounded border border-border p-3" data-testid="observability-mobile-panel">
      <h4 className="text-sm font-semibold">{ar ? 'المراقبة على الهاتف' : 'Observability on mobile'}</h4>
      {q.isError && (
        <p role="alert" className="text-sm text-danger">
          {ar ? 'تعذّرت قراءة ملخص المراقبة.' : 'The observability summary could not be read.'}
        </p>
      )}
      {s && (
        <>
          <p className="text-sm text-mute">
            {s.enabled ? (ar ? 'مفعّل' : 'On') : (ar ? 'مطفأ' : 'Off')}
            {' · '}{ar ? 'المصدّر' : 'Exporter'}: {s.exporterEnabled ? (ar ? 'مفعّل' : 'On') : (ar ? 'مطفأ' : 'Off')}
            {' · '}{ar ? 'تنبيهات مفتوحة' : 'Open alerts'}: {s.openAlerts}
            {' · '}{s.worstState}
          </p>
          <ul className="space-y-1">
            {s.slos.map((row) => <SloRow key={row.key} row={row} />)}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn" data-testid="observability-mobile-traces"
              onClick={() => void loadTraces()}>
              {traceCount === null
                ? (ar ? 'تحميل التتبعات' : 'Load traces')
                : cursor
                  ? (ar ? 'المزيد من التتبعات' : 'More traces')
                  : (ar ? 'إعادة تحميل التتبعات' : 'Reload traces')}
            </button>
            {traceCount !== null && (
              <span className="text-sm text-mute">{traceCount} {ar ? 'تتبع' : 'traces'}</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
