/**
 * Package 60 (Expo / OneSignal): native mobile-push providers beside
 * FCM/APNs. Request builders and response parsers for the Expo Push API
 * (exp.host, chunked at 100, receipts) and the OneSignal REST API
 * (api.onesignal.com, app id + sealed REST key). Hosts are fixed official
 * hosts; the caller sends through pinned-https and records every outcome
 * with classifyPushOutcome. Pure functions, no I/O, no secret in returns
 * except the Authorization header the caller must send.
 */
export interface PushMessage {
  token: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export const EXPO_HOST = 'exp.host';
export const ONESIGNAL_HOST = 'api.onesignal.com';
export const EXPO_CHUNK = 100;

export function expoSendCall(messages: PushMessage[]): {
  url: string; headers: Record<string, string>; body: string;
} {
  if (messages.length === 0 || messages.length > EXPO_CHUNK) {
    throw new Error(`expo chunk must hold 1..${EXPO_CHUNK} messages`);
  }
  return {
    url: `https://${EXPO_HOST}/--/api/v2/push/send`,
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(messages.map((m) => ({
      to: m.token, title: m.title, body: m.body, data: m.data ?? {},
      sound: 'default', priority: 'high',
    }))),
  };
}

export function expoReceiptCall(ids: string[]): {
  url: string; headers: Record<string, string>; body: string;
} {
  if (ids.length > 1000) throw new Error('expo receipts call holds at most 1000 ids');
  return {
    url: `https://${EXPO_HOST}/--/api/v2/push/getReceipts`,
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ ids }),
  };
}

export interface ExpoTicket {
  ok: boolean;
  receiptId: string | null;
  errorCode: string | null;
}

export function parseExpoTickets(payload: unknown): ExpoTicket[] {
  const data = (payload as { data?: unknown[] } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data.map((t) => {
    const o = (t ?? {}) as Record<string, unknown>;
    const details = (o.details ?? {}) as Record<string, unknown>;
    return {
      ok: o.status === 'ok',
      receiptId: typeof o.id === 'string' ? o.id : null,
      errorCode: typeof details.error === 'string' ? details.error : null,
    };
  });
}

export function chunkExpo(messages: PushMessage[]): PushMessage[][] {
  const out: PushMessage[][] = [];
  for (let i = 0; i < messages.length; i += EXPO_CHUNK) {
    out.push(messages.slice(i, i + EXPO_CHUNK));
  }
  return out;
}

export function oneSignalSendCall(cfg: {
  appId: string; restApiKey: string;
}, messages: PushMessage[]): {
  url: string; headers: Record<string, string>; body: string;
} {
  if (!cfg.appId || !cfg.restApiKey) throw new Error('onesignal app id and sealed key required');
  if (messages.length === 0) throw new Error('onesignal send needs at least one message');
  const tokens = [...new Set(messages.map((m) => m.token))];
  const first = messages[0];
  return {
    url: `https://${ONESIGNAL_HOST}/notifications`,
    headers: {
      'content-type': 'application/json',
      authorization: `Basic ${cfg.restApiKey}`,
    },
    body: JSON.stringify({
      app_id: cfg.appId,
      include_subscription_ids: tokens,
      headings: { en: first?.title ?? '' },
      contents: { en: first?.body ?? '' },
      data: first?.data ?? {},
    }),
  };
}

/** OneSignal connection test: read the app with the sealed key (point 4). */
export function oneSignalProbeCall(cfg: { appId: string; restApiKey: string }): {
  url: string; headers: Record<string, string>;
} {
  return {
    url: `https://${ONESIGNAL_HOST}/apps/${encodeURIComponent(cfg.appId)}`,
    headers: { authorization: `Basic ${cfg.restApiKey}` },
  };
}

export function parseOneSignalResult(payload: unknown): {
  ok: boolean; notificationId: string | null; recipients: number | null; errors: string[];
} {
  const o = (payload ?? {}) as Record<string, unknown>;
  const errors = Array.isArray(o.errors)
    ? o.errors.map((e) => (typeof e === 'string' ? e
      : String((e as Record<string, unknown>)?.message ?? (e as Record<string, unknown>)?.code ?? 'error'))) : [];
  return {
    ok: typeof o.id === 'string' && o.id.length > 0 && errors.length === 0,
    notificationId: typeof o.id === 'string' && o.id ? o.id : null,
    recipients: typeof o.recipients === 'number' ? o.recipients : null,
    errors,
  };
}

export interface ExpoReceipt { id: string; ok: boolean; errorCode: string | null }

/** Parse Expo getReceipts payload (point 6): applied locally to prune gone tokens. */
export function parseExpoReceipts(payload: unknown): ExpoReceipt[] {
  const data = (payload as { data?: Record<string, unknown> } | null)?.data;
  if (!data || typeof data !== 'object') return [];
  return Object.entries(data).map(([id, v]) => {
    const o = (v ?? {}) as Record<string, unknown>;
    const details = (o.details ?? {}) as Record<string, unknown>;
    return {
      id, ok: o.status === 'ok',
      errorCode: typeof details.error === 'string' ? details.error : null,
    };
  });
}

/** OneSignal inbound sync (point 6): page the app's subscriptions on the fixed
 * host so disabled/invalid ones are applied back to the local register. */
export function oneSignalSubscriptionsCall(
  cfg: { appId: string; restApiKey: string }, limit: number, offset: number,
): { url: string; headers: Record<string, string> } {
  if (!cfg.appId || !cfg.restApiKey) throw new Error('onesignal app id and sealed key required');
  const lim = Math.max(1, Math.min(limit || 300, 300));
  const off = Math.max(0, offset || 0);
  return {
    url: `https://${ONESIGNAL_HOST}/apps/${encodeURIComponent(cfg.appId)}/subscriptions?limit=${lim}&offset=${off}`,
    headers: { authorization: `Basic ${cfg.restApiKey}`, accept: 'application/json' },
  };
}

export interface OneSignalSubscription { id: string; enabled: boolean; invalid: boolean }

/** Parse one OneSignal subscriptions page; only id + enabled/invalid flags are kept. */
export function parseOneSignalSubscriptions(payload: unknown): OneSignalSubscription[] {
  const o = (payload ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(o.subscriptions) ? o.subscriptions
    : Array.isArray(o.players) ? o.players : [];
  const out: OneSignalSubscription[] = [];
  for (const r of rows) {
    const row = (r ?? {}) as Record<string, unknown>;
    if (typeof row.id !== 'string' || !row.id) continue;
    out.push({
      id: row.id,
      enabled: row.enabled !== false && row.notification_types !== -2,
      invalid: row.invalid_identifier === true || row.notification_types === -2,
    });
  }
  return out;
}
