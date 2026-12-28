import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useConnectMobileFeatures, resolveConnectMobileSettings } from '@/api/connectMobile';
import { useMe } from '@/api/hooks';
import {
  connectE2eSession,
  type ConnectE2eSession, type SessionState,
} from '../../../connectmobile/src/shell';
import {
  payloadCarriesSecret,
  type E2eDeliveryLogEntry, type E2eTransportResponse,
} from '../../../connectmobile/src/e2e';

/**
 * Connect Mobile E2E session, rendered by the Capacitor app (this web
 * app packaged for iOS/Android) inside Connect E2E settings. The shell
 * session owns the one mobile E2E client for the signed-in user; the
 * transport is the shell's authenticated API client (session cookie, so
 * no bearer token is held on the device) and a payload carrying a
 * secret field is refused before it is offered to send. Private keys
 * stay in the device key store and never enter the session.
 */
export function ConnectE2eMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const me = useMe(true);
  const features = useConnectMobileFeatures();
  const [result, setResult] = useState<string | null>(null);
  const [log, setLog] = useState<readonly E2eDeliveryLogEntry[]>([]);
  const [busy, setBusy] = useState(false);

  const session: ConnectE2eSession | null = useMemo(() => {
    const userId = me.data?.user.id;
    const deviceId = typeof localStorage === 'undefined'
      ? null : localStorage.getItem('connect-e2e-device-id');
    const state: SessionState = userId && deviceId
      ? { kind: 'active', deviceId, userId }
      : { kind: 'signedOut' };
    const transport = async (req: {
      method: 'GET' | 'POST' | 'DELETE'; path: string; body?: unknown;
      headers: Record<string, string>;
    }): Promise<E2eTransportResponse> => {
      if (req.body !== undefined && payloadCarriesSecret(req.body)) {
        return { status: 400, body: { error: 'secret_in_payload' } };
      }
      try {
        const body = req.method === 'GET'
          ? await api.get<unknown>(req.path)
          : req.method === 'POST'
            ? await api.post<unknown>(req.path, { body: req.body ?? {} })
            : await api.del<unknown>(req.path, { body: req.body ?? {} });
        return { status: 200, body };
      } catch (e) {
        const status = (e as { status?: unknown }).status;
        if (typeof status === 'number') return { status, body: null };
        throw e;
      }
    };
    return connectE2eSession(state, {
      transport,
      settings: () => resolveConnectMobileSettings(features.data?.settings),
    });
  }, [me.data?.user.id, features.data?.settings]);

  const refresh = async () => {
    if (!session) return;
    setBusy(true);
    setResult(null);
    try {
      const [settings, identity, devices] = await Promise.all([
        session.e2eSettings(), session.identity(), session.devices(),
      ]);
      setResult(JSON.stringify({
        enabled: settings.enabled,
        has_identity: identity.has_identity,
        devices: Array.isArray(devices) ? devices.length : 0,
        retry: session.retryPolicy(1, 503),
        secret_payload_refused: session.payloadRefused({ private_key: 'x' }),
      }));
    } catch (e) {
      setResult(session.isRefusal(e) ? e.reason : (e instanceof Error ? e.message : String(e)));
    } finally {
      setLog(session.deliveryLog());
      setBusy(false);
    }
  };

  return (
    <section className="space-y-2 rounded border border-line p-3" data-testid="connect-e2e-mobile-panel">
      <h3 className="text-sm font-bold">
        {ar ? 'جلسة التشفير على الهاتف' : 'E2E session on mobile'}
      </h3>
      {!session && (
        <p className="text-sm text-mute">
          {ar
            ? 'لا جلسة نشطة: سجّل هذا الجهاز وفعّل التطبيق أولًا.'
            : 'No active session: register this device and enable the app first.'}
        </p>
      )}
      {session && (
        <>
          <p className="text-sm text-mute">
            {ar ? 'الشاشة' : 'Screen'}: {session.screen}
          </p>
          <button type="button" className="btn" data-testid="connect-e2e-mobile-refresh"
            disabled={busy} onClick={() => void refresh()}>
            {ar ? 'تحديث حالة الجلسة' : 'Refresh session state'}
          </button>
        </>
      )}
      {result && <p className="break-all text-xs text-mute" role="status">{result}</p>}
      {log.length > 0 && (
        <ul className="space-y-0.5 text-xs text-mute" data-testid="connect-e2e-mobile-log">
          {log.map((entry, i) => (
            <li key={`${entry.at}-${i}`} dir="ltr">
              {entry.method} {entry.path} · {entry.status ?? 'network'} · {entry.outcome}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
