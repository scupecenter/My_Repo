import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  dispatchItsmAction, itsmScreenFor,
  type ItsmScreenModel, type ItsmShellAction, type ItsmTransport,
} from '../../../../connectmobile/src/shell';
import type {
  ItsmConnectionState, ItsmLanguage,
} from '../../../../connectmobile/src/itsm';

/**
 * Connect Mobile ServiceNow/Zendesk screen, rendered by the Capacitor
 * app (this web app packaged for iOS/Android) inside Integration
 * Framework settings. The shell screen model decides visibility/state
 * and every action is dispatched through the shell dispatcher over the
 * authenticated API client; while the connection is OFF the surface
 * builders refuse on the device and the server refuses again.
 */
const transport: ItsmTransport = (request) => (request.method === 'GET'
  ? api.get<unknown>(request.path)
  : api.post<unknown>(request.path, { body: request.body ?? {} }));

interface ConnectionRow {
  key: string; provider: string; enabled: boolean;
  has_secret: boolean; config: Record<string, unknown>;
}

export function ItsmMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const language: ItsmLanguage = ar ? 'ar' : 'en';
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [title, setTitle] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery<ConnectionRow[]>({
    queryKey: ['itsm-mobile-connections'],
    queryFn: async () => {
      const data = await api.get<{ items?: ConnectionRow[] }>(
        '/settings/integrations/connections');
      return data.items ?? [];
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const row = (q.data ?? []).find(
    (c) => c.provider === 'servicenow' || c.provider === 'zendesk') ?? null;
  const state: ItsmConnectionState | null = row
    ? { key: row.key, provider: row.provider, enabled: row.enabled,
        has_secret: row.has_secret, config: row.config ?? {} }
    : null;
  // The connections door itself requires admin.settings on the server, so
  // a successful read proves the holder; a refused read renders nothing.
  const screen: ItsmScreenModel | null = q.isSuccess
    ? itsmScreenFor(state, ['admin.settings'], language)
    : null;

  const run = async (action: ItsmShellAction) => {
    setBusy(true);
    setResult(null);
    try {
      const data = await dispatchItsmAction(transport, state, action);
      setResult(JSON.stringify(data).slice(0, 500));
      void qc.invalidateQueries({ queryKey: ['itsm-mobile-connections'] });
      void qc.invalidateQueries({ queryKey: ['integration-connections'] });
    } catch (e) {
      setResult(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const confirmRun = (action: ItsmShellAction, label: string) => {
    if (window.confirm(label)) void run(action);
  };

  if (q.isError) return null;
  return (
    <section className="mt-3 space-y-2 rounded border border-border p-3"
      data-testid="itsm-mobile-panel" data-route={screen?.routeId}>
      <h3 className="font-semibold">{screen?.title ?? (ar ? 'تذاكر ServiceNow وZendesk' : 'ServiceNow / Zendesk tickets')}</h3>
      {screen && (
        <>
          <p className="text-sm text-mute">
            {screen.stateLabel}
            {row && <> · <span dir="ltr">{row.key}</span> · <span dir="ltr">{row.provider}</span></>}
            {' · '}<span dir="ltr">{screen.connectionsPath}</span>
            {' · '}<span dir="ltr">{screen.templatesPath}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <input className="input max-w-xs" data-testid="itsm-mobile-reason"
              value={reason} onChange={(e) => setReason(e.target.value)}
              aria-label={ar ? 'السبب' : 'Reason'} />
            <input className="input max-w-xs" data-testid="itsm-mobile-title"
              value={title} onChange={(e) => setTitle(e.target.value)}
              aria-label={ar ? 'عنوان التذكرة' : 'Ticket title'} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="itsm-mobile-sync" disabled={busy}
              onClick={() => void run({ kind: 'sync', reason })}>
              {screen.syncLabel}
            </button>
            <button type="button" className="btn" data-testid="itsm-mobile-push" disabled={busy}
              onClick={() => void run({ kind: 'push', input: { action: 'create', title, reason } })}>
              {screen.pushLabel}
            </button>
            <button type="button" className="btn" data-testid="itsm-mobile-test" disabled={busy || !row}
              onClick={() => row && void run({ kind: 'test', key: row.key, reason })}>
              {ar ? 'اختبار الاتصال' : 'Test connection'}
            </button>
            <button type="button" className="btn" data-testid="itsm-mobile-report" disabled={busy}
              onClick={() => void run({ kind: 'report' })}>
              {screen.reportLabel}
            </button>
            <button type="button" className="btn" data-testid="itsm-mobile-delete-links" disabled={busy || !row}
              onClick={() => row && confirmRun(
                { kind: 'deleteLinks', key: row.key, reason },
                ar ? 'حذف روابط التذاكر؟' : 'Delete ticket links?')}>
              {ar ? 'حذف روابط التذاكر' : 'Delete ticket links'}
            </button>
            <button type="button" className="btn" data-testid="itsm-mobile-delete" disabled={busy || !row}
              onClick={() => row && confirmRun(
                { kind: 'deleteConnection', key: row.key, reason },
                ar ? 'حذف الاتصال؟' : 'Delete connection?')}>
              {ar ? 'حذف الاتصال' : 'Delete connection'}
            </button>
          </div>
          {result && <p className="break-all text-xs text-mute" role="status">{result}</p>}
        </>
      )}
    </section>
  );
}
