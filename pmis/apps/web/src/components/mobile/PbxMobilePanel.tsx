import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  PBX_ENDPOINTS, PBX_LABELS, PBX_PERMISSION_KEY, PBX_ROUTE_ID,
  buildPbxCallRequest, buildPbxDeleteRequest, buildPbxExtensionLinkUserRequest,
  buildPbxHangupRequest, buildPbxListRequest, buildPbxReportRequest,
  buildPbxSyncRequest, buildPbxTestConnectionRequest, evaluatePbxCall,
  pbxEnabled, pbxNextPageRequest,
  type PbxCall, type PbxCdr, type PbxExtension, type PbxLanguage, type PbxPage,
  type PbxRecording, type PbxRefusal, type PbxReport, type PbxRequest,
  type PbxSettingState,
} from '../../../../connectmobile/src/pbx';

/**
 * Connect Mobile PBX / SIP telephony screen, rendered by the Capacitor
 * app (this web app packaged for iOS/Android) inside the PBX integration
 * section. Every request is built by the mobile surface builders
 * (direction, reason and OFF refusals included) and dispatched over the
 * authenticated API client; no secret ever reaches the device.
 */
type Resource = 'calls' | 'extensions' | 'recordings' | 'cdr';
type AnyPage = PbxPage<PbxCall> | PbxPage<PbxExtension> | PbxPage<PbxRecording> | PbxPage<PbxCdr>;

const dispatch = (request: PbxRequest): Promise<unknown> => (request.method === 'GET'
  ? api.get<unknown>(request.path)
  : api.post<unknown>(request.path, { body: request.body ?? {} }));

export function PbxMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const language: PbxLanguage = ar ? 'ar' : 'en';
  const labels = PBX_LABELS[language];
  const qc = useQueryClient();
  const [destination, setDestination] = useState('');
  const [reason, setReason] = useState('');
  const [callId, setCallId] = useState('');
  const [extensionId, setExtensionId] = useState('');
  const [userId, setUserId] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState<{ resource: Resource; data: AnyPage } | null>(null);
  const [report, setReport] = useState<PbxReport | null>(null);
  const q = useQuery<PbxSettingState | null>({
    queryKey: ['pbx-mobile-state'],
    queryFn: async () => {
      const data = await api.get<{ items?: PbxSettingState[] }>(
        '/settings/integrations/external');
      return (data.items ?? []).find((i) => i.kind === 'pbx') ?? null;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const state = q.data ?? null;
  const enabled = pbxEnabled(state);

  const run = async (build: () => PbxRequest) => {
    setBusy(true);
    setResult(null);
    try {
      const data = await dispatch(build());
      setResult(JSON.stringify(data).slice(0, 500));
      void qc.invalidateQueries({ queryKey: ['pbx-mobile-state'] });
    } catch (e) {
      setResult(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const call = () => {
    const dedupKey = `pbx-${crypto.randomUUID()}`;
    const verdict = evaluatePbxCall(state, destination, dedupKey, reason);
    if (!verdict.allowed) {
      const refusal: PbxRefusal | undefined = verdict.refusal;
      setResult(`${labels.off}: ${refusal ?? ''}`);
      return;
    }
    void run(() => buildPbxCallRequest(state, destination, dedupKey, reason));
  };
  const list = async (resource: Resource, request: PbxRequest) => {
    setBusy(true);
    try {
      const data = await dispatch(request) as AnyPage;
      setPage({ resource, data });
    } catch (e) {
      setResult(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const nextPage = () => {
    if (!page) return;
    const request = pbxNextPageRequest(page.resource, page.data as PbxPage<unknown>);
    if (request) void list(page.resource, request);
  };
  const loadReport = async () => {
    setBusy(true);
    try {
      setReport(await dispatch(buildPbxReportRequest()) as PbxReport);
    } catch (e) {
      setResult(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (q.isError) return null;
  return (
    <section className="mt-3 space-y-2 rounded border border-border p-3"
      data-testid="pbx-mobile-panel" data-route={PBX_ROUTE_ID} data-permission={PBX_PERMISSION_KEY}>
      <h4 className="text-sm font-semibold">
        {labels.title} · {enabled ? labels.on : labels.off}
      </h4>
      <p className="break-all text-xs text-mute" dir="ltr">
        {PBX_ENDPOINTS.calls} · {PBX_ENDPOINTS.extensions} · {PBX_ENDPOINTS.recordings}
        {' · '}{PBX_ENDPOINTS.cdr} · {PBX_ENDPOINTS.report} · {PBX_ENDPOINTS.sync}
        {' · '}{PBX_ENDPOINTS.testConnection} · {PBX_ENDPOINTS.delete}
      </p>
      <div className="flex flex-wrap gap-2">
        <input className="input max-w-xs" data-testid="pbx-mobile-destination" dir="ltr"
          value={destination} onChange={(e) => setDestination(e.target.value)}
          aria-label={labels.destination} />
        <input className="input max-w-xs" data-testid="pbx-mobile-reason"
          value={reason} onChange={(e) => setReason(e.target.value)}
          aria-label={ar ? 'السبب' : 'Reason'} />
        <input className="input max-w-xs" data-testid="pbx-mobile-call-id" dir="ltr"
          value={callId} onChange={(e) => setCallId(e.target.value)}
          aria-label={ar ? 'معرّف المكالمة' : 'Call id'} />
        <input className="input max-w-xs" data-testid="pbx-mobile-extension-id" dir="ltr"
          value={extensionId} onChange={(e) => setExtensionId(e.target.value)}
          aria-label={labels.extensions} />
        <input className="input max-w-xs" data-testid="pbx-mobile-user-id" dir="ltr"
          value={userId} onChange={(e) => setUserId(e.target.value)}
          aria-label={ar ? 'معرّف المستخدم' : 'User id'} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="pbx-mobile-call" disabled={busy} onClick={call}>
          {labels.call}
        </button>
        <button type="button" className="btn" data-testid="pbx-mobile-sync" disabled={busy}
          onClick={() => void run(() => buildPbxSyncRequest(state, reason))}>
          {labels.sync}
        </button>
        <button type="button" className="btn" data-testid="pbx-mobile-test" disabled={busy}
          onClick={() => void run(() => buildPbxTestConnectionRequest(reason))}>
          {labels.testConnection}
        </button>
        <button type="button" className="btn" data-testid="pbx-mobile-hangup" disabled={busy}
          onClick={() => void run(() => buildPbxHangupRequest(callId, reason))}>
          {labels.hangup}
        </button>
        <button type="button" className="btn" data-testid="pbx-mobile-link-user" disabled={busy}
          onClick={() => void run(() => buildPbxExtensionLinkUserRequest(
            extensionId, userId.trim() ? userId.trim() : null, reason))}>
          {labels.linkExtensionUser}
        </button>
        <button type="button" className="btn" data-testid="pbx-mobile-delete" disabled={busy}
          onClick={() => {
            if (window.confirm(labels.deleteConnection)) {
              void run(() => buildPbxDeleteRequest(reason));
            }
          }}>
          {labels.deleteConnection}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy}
          onClick={() => void list('calls', buildPbxListRequest('calls'))}>
          {ar ? 'المكالمات' : 'Calls'}
        </button>
        <button type="button" className="btn" disabled={busy}
          onClick={() => void list('extensions', buildPbxListRequest('extensions'))}>
          {labels.extensions}
        </button>
        <button type="button" className="btn" disabled={busy}
          onClick={() => void list('recordings', buildPbxListRequest('recordings'))}>
          {labels.recordings}
        </button>
        <button type="button" className="btn" disabled={busy}
          onClick={() => void list('cdr', buildPbxListRequest('cdr'))}>
          {labels.cdr}
        </button>
        <button type="button" className="btn" data-testid="pbx-mobile-report" disabled={busy}
          onClick={() => void loadReport()}>
          {labels.report}
        </button>
        {page && page.data.next_offset !== null && (
          <button type="button" className="btn" data-testid="pbx-mobile-next" disabled={busy} onClick={nextPage}>
            {ar ? 'المزيد' : 'Load more'}
          </button>
        )}
      </div>
      {page && (
        <p className="text-sm text-mute" data-testid="pbx-mobile-page">
          {page.resource}: {page.data.items.length}/{page.data.total}
          {page.resource === 'calls' && (page.data as PbxPage<PbxCall>).items[0] && (
            <> · {(page.data as PbxPage<PbxCall>).items[0]!.status}</>
          )}
          {page.resource === 'extensions' && (page.data as PbxPage<PbxExtension>).items[0] && (
            <> · {(page.data as PbxPage<PbxExtension>).items[0]!.extension}</>
          )}
          {page.resource === 'recordings' && (page.data as PbxPage<PbxRecording>).items[0] && (
            <> · {(page.data as PbxPage<PbxRecording>).items[0]!.status}</>
          )}
          {page.resource === 'cdr' && (page.data as PbxPage<PbxCdr>).items[0] && (
            <> · {(page.data as PbxPage<PbxCdr>).items[0]!.disposition ?? ''}</>
          )}
        </p>
      )}
      {report && (
        <p className="text-sm text-mute" data-testid="pbx-mobile-report-result">
          {labels.report}: {report.calls_total} · {labels.extensions}: {report.extensions_total}
          {' · '}{labels.recordings}: {report.recordings_total} · CDR: {report.cdr_total}
          {' · '}{labels.conflicts}: {report.conflicts}
        </p>
      )}
      {result && <p className="break-all text-xs text-mute" role="status">{result}</p>}
    </section>
  );
}
