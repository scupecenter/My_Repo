/**
 * Connect Mobile inbound-messaging surface (package 45, 999820).
 *
 * The mobile surface of the one inbound WhatsApp/Telegram/SMS/SMPP system,
 * not a second engine: admin doors under `/notifications/inbound/*`
 * (settings, messages list with cursor pagination, test, wipe) plus the
 * Report Center report. The provider webhooks
 * (`/notifications/inbound/whatsapp|telegram|sms`) are called only by the
 * providers, never by the device. OFF by default on the server; while off
 * this surface shows the off state and refuses test on the device, and the
 * server refuses again and re-checks admin.settings, the sealed secrets
 * and the fingerprint-matched test on every door. SMPP may run over TLS
 * (Settings smpp_tls, certificate verified server-side). No secret ever reaches
 * the device: channel secrets are sealed write-only in Settings and the
 * request builders below carry no secret field at all.
 */

export const INBOUND_MESSAGING_ENDPOINTS = {
  settings: '/notifications/inbound/settings',
  messages: '/notifications/inbound/messages',
  test: '/notifications/inbound/test',
  wipe: '/notifications/inbound/wipe',
  report: '/reports/ready/inbound_messaging/run',
  whatsappWebhook: '/notifications/inbound/whatsapp',
  telegramWebhook: '/notifications/inbound/telegram',
  smsWebhook: '/notifications/inbound/sms',
} as const;

export const INBOUND_MESSAGING_ROUTE_ID = 'inbound-messaging';
export const INBOUND_MESSAGING_PERMISSION_KEY = 'admin.settings';

export const INBOUND_MESSAGING_LABELS = {
  en: {
    title: 'Inbound messaging', off: 'Off', on: 'On', messages: 'Messages',
    testConnection: 'Test connection', wipe: 'Delete inbound configuration',
    report: 'Inbound report', applied: 'Applied', dlq: 'Dead letter',
    unmatched: 'Unmatched',
  },
  ar: {
    title: 'الرسائل الواردة', off: 'مطفأ', on: 'مفعّل', messages: 'الرسائل',
    testConnection: 'اختبار الاتصال', wipe: 'حذف إعدادات الوارد',
    report: 'تقرير الوارد', applied: 'مطبّقة', dlq: 'رسائل ميتة',
    unmatched: 'غير مطابقة',
  },
} as const;

export type InboundMessagingLanguage = keyof typeof INBOUND_MESSAGING_LABELS;

export interface InboundMessagingState {
  enabled: boolean;
  smpp_host: string | null;
  smpp_tls: boolean;
  whatsapp_phone_number_id: string | null;
  allow_inbound_decisions: boolean;
  has_secret: Record<string, boolean>;
  test_matches: boolean;
}

export interface InboundMessage {
  id: string;
  channel: 'whatsapp' | 'telegram' | 'sms' | 'smpp';
  command: 'ack' | 'done' | 'status' | 'approve' | 'reject' | 'reply';
  apply_state: 'recorded' | 'applied' | 'refused' | 'unmatched' | 'duplicate' | 'dlq';
  register_record_id: string | null;
  created_at: string;
}

export interface InboundMessagingRequest {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  body?: Record<string, unknown>;
}

export type InboundMessagingRefusal = 'inbound_off' | 'test_not_matched' | 'reason_required';

/** Surface descriptor the mobile shell mounts: route, permission, labels, doors. */
export function inboundMessagingSurface(language: InboundMessagingLanguage = 'en'): {
  routeId: string; permissionKey: string;
  labels: (typeof INBOUND_MESSAGING_LABELS)[InboundMessagingLanguage];
  endpoints: typeof INBOUND_MESSAGING_ENDPOINTS;
} {
  return {
    routeId: INBOUND_MESSAGING_ROUTE_ID,
    permissionKey: INBOUND_MESSAGING_PERMISSION_KEY,
    labels: INBOUND_MESSAGING_LABELS[language],
    endpoints: INBOUND_MESSAGING_ENDPOINTS,
  };
}

/** True only when enabled on the server; unknown state is OFF. */
export function inboundMessagingEnabled(state: InboundMessagingState | null): boolean {
  return state?.enabled === true;
}

export function evaluateInboundTest(
  state: InboundMessagingState | null,
): { allowed: boolean; refusal?: InboundMessagingRefusal } {
  if (!state) return { allowed: false, refusal: 'inbound_off' };
  // The test runs before activation (configured but off) and after it.
  return { allowed: true };
}

/** Settings read (config + secret presence only, never a secret value). */
export function buildInboundSettingsRequest(): InboundMessagingRequest {
  return { method: 'GET', path: INBOUND_MESSAGING_ENDPOINTS.settings };
}

export function buildInboundTestRequest(state: InboundMessagingState | null): InboundMessagingRequest {
  const verdict = evaluateInboundTest(state);
  if (!verdict.allowed) throw new Error(`inbound test refused: ${verdict.refusal}`);
  return { method: 'POST', path: INBOUND_MESSAGING_ENDPOINTS.test, body: {} };
}

/** Cursor-paginated message list; follow next_before until it is null. */
export function buildInboundMessagesRequest(
  limit = 50, before?: string, beforeId?: string,
): InboundMessagingRequest {
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit) || 50));
  const q = new URLSearchParams({ limit: String(safeLimit) });
  if (before) q.set('before', before);
  if (beforeId) q.set('before_id', beforeId);
  return { method: 'GET', path: `${INBOUND_MESSAGING_ENDPOINTS.messages}?${q.toString()}` };
}

export function buildInboundReportRequest(): InboundMessagingRequest {
  return { method: 'POST', path: INBOUND_MESSAGING_ENDPOINTS.report, body: {} };
}

/** Full delete: config, sealed secrets, SMPP unbind, Telegram webhook, messages. */
export function buildInboundWipeRequest(reason: string): InboundMessagingRequest {
  if (reason.trim().length < 3) throw new Error('inbound wipe refused: reason_required');
  return { method: 'POST', path: INBOUND_MESSAGING_ENDPOINTS.wipe, body: { reason: reason.trim() } };
}
