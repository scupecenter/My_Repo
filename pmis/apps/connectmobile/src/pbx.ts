/**
 * Connect Mobile PBX / SIP telephony surface (point 53).
 *
 * This is the mobile surface of the one PBX external integration, not a
 * second engine: the server doors are the System Admin settings endpoints
 * under `/settings/integrations/external/pbx/*` (test-connection with the
 * activation proof, click-to-call originate, calls/extensions/recordings/
 * CDR lists, report, sync, delete, hangup). The signed inbound webhook
 * `/integrations/pbx/webhook` is provider-only in api mode and is never a
 * mobile outbound. The kind is
 * OFF by default on the server; while it is off this surface shows the off
 * state and refuses originate/sync on the device, and the server refuses
 * them again (403) and re-checks admin.settings, direction, the sealed
 * secret and the activation proof on every door. No secret ever reaches
 * the device: the sealed api_token/webhook_secret are entered in Settings
 * on the web, are never returned by any endpoint, and the request builders
 * below carry no secret field at all.
 */

export const PBX_ENDPOINTS = {
  testConnection: '/settings/integrations/external/pbx/test-connection',
  calls: '/settings/integrations/external/pbx/calls',
  extensions: '/settings/integrations/external/pbx/extensions',
  recordings: '/settings/integrations/external/pbx/recordings',
  cdr: '/settings/integrations/external/pbx/cdr',
  report: '/settings/integrations/external/pbx/report',
  sync: '/settings/integrations/external/pbx/sync',
  extensionLinkUser: (id: string) => `/settings/integrations/external/pbx/extensions/${encodeURIComponent(id)}/link-user`,
  hangup: (id: string) => `/settings/integrations/external/pbx/calls/${encodeURIComponent(id)}/hangup`,
  delete: '/settings/integrations/external/pbx/delete',
} as const;

/** Deep-link route of the PBX screen in the shell. */
export const PBX_ROUTE_ID = 'pbx';

/** The one permission every PBX door checks on the server. */
export const PBX_PERMISSION_KEY = 'admin.settings';

export const PBX_LABELS = {
  en: {
    title: 'PBX telephony',
    off: 'Off',
    on: 'On',
    call: 'Call',
    destination: 'Destination number',
    sync: 'Sync extensions, recordings and CDR',
    report: 'Calls report',
    extensions: 'Extensions',
    recordings: 'Recordings',
    cdr: 'Call detail records',
    conflicts: 'Conflicts',
    testConnection: 'Test connection',
    deleteConnection: 'Delete connection',
    linkExtensionUser: 'Link extension user',
    hangup: 'Hang up',
  },
  ar: {
    title: 'مقسم الهاتف PBX',
    off: 'مطفأ',
    on: 'مفعّل',
    call: 'اتصال',
    destination: 'رقم الوجهة',
    sync: 'مزامنة التحويلات والتسجيلات وCDR',
    report: 'تقرير المكالمات',
    extensions: 'التحويلات',
    recordings: 'التسجيلات',
    cdr: 'سجلات المكالمات CDR',
    conflicts: 'التعارضات',
    testConnection: 'اختبار الاتصال',
    deleteConnection: 'حذف الاتصال',
    linkExtensionUser: 'ربط مستخدم التحويلة',
    hangup: 'إنهاء المكالمة',
  },
} as const;

export type PbxLanguage = keyof typeof PBX_LABELS;

/** The server setting row as `GET /settings/integrations/external` returns it (no secret, no proof). */
export interface PbxSettingState {
  kind: 'pbx';
  enabled: boolean;
  has_secret: boolean;
  config: Record<string, unknown>;
}

export interface PbxCall {
  id: string;
  dedup_key: string;
  provider_call_id: string | null;
  direction: 'inbound' | 'outbound';
  status: string;
  from_number: string | null;
  to_number: string | null;
  extension: string | null;
  extension_id: string | null;
  duration_seconds: number | null;
  attempts: number;
  error: string | null;
  conflict_status: string;
  created_at: string;
  duplicate?: boolean;
}

export interface PbxExtension {
  id: string;
  extension: string;
  provider_extension_id: string | null;
  display_name: string | null;
  sip_username: string | null;
  status: string;
  user_id: string | null;
}

export interface PbxRecording {
  id: string;
  call_id: string;
  provider_recording_id: string;
  format: string | null;
  duration_seconds: number | null;
  status: string;
}

export interface PbxCdr {
  id: string;
  call_id: string;
  extension_id: string | null;
  provider_call_id: string | null;
  disposition: string | null;
  bill_seconds: number | null;
  ring_seconds: number | null;
}

export interface PbxReport {
  calls_total: number;
  extensions_total: number;
  recordings_total: number;
  cdr_total: number;
  conflicts: number;
  dead_letter: number;
  bill_seconds_total: number;
  duration_seconds_total: number;
}

/** One paginated list answer; `next_offset` null means the list is complete. */
export interface PbxPage<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  next_offset: number | null;
}

export interface PbxRequest {
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
}

export type PbxRefusal = 'pbx_off' | 'direction_inbound' | 'direction_outbound'
  | 'invalid_destination' | 'invalid_dedup_key' | 'reason_required' | 'call_required'
  | 'extension_required';

const DESTINATION = /^\+?[0-9*#]{2,24}$/;
const EXTENSION = /^[0-9*#]{2,20}$/;

const directionOf = (state: PbxSettingState | null): string =>
  typeof state?.config?.direction === 'string' ? state.config.direction : 'two_way';

/** True only when the server kind is enabled; unknown state is OFF (fail closed). */
export function pbxEnabled(state: PbxSettingState | null): boolean {
  return state?.kind === 'pbx' && state.enabled === true;
}

/**
 * Decide, on the device, whether a click-to-call may be sent — the same
 * rules the server enforces, so the person sees the reason before sending.
 */
export function evaluatePbxCall(
  state: PbxSettingState | null,
  destination: string,
  dedupKey: string,
  reason: string,
): { allowed: boolean; refusal?: PbxRefusal } {
  if (!pbxEnabled(state)) return { allowed: false, refusal: 'pbx_off' };
  if (directionOf(state) === 'inbound') return { allowed: false, refusal: 'direction_inbound' };
  if (!DESTINATION.test(destination.trim())) return { allowed: false, refusal: 'invalid_destination' };
  if (dedupKey.trim().length < 8 || dedupKey.trim().length > 200) {
    return { allowed: false, refusal: 'invalid_dedup_key' };
  }
  if (reason.trim().length < 3) return { allowed: false, refusal: 'reason_required' };
  return { allowed: true };
}

/** Build the originate request; refuses (throws) exactly when evaluatePbxCall refuses. */
export function buildPbxCallRequest(
  state: PbxSettingState | null,
  destination: string,
  dedupKey: string,
  reason: string,
  fromExtension?: string,
): PbxRequest {
  const verdict = evaluatePbxCall(state, destination, dedupKey, reason);
  if (!verdict.allowed) throw new Error(`pbx call refused: ${verdict.refusal}`);
  const body: Record<string, unknown> = {
    destination: destination.trim(),
    dedup_key: dedupKey.trim(),
    reason: reason.trim(),
  };
  if (fromExtension && EXTENSION.test(fromExtension.trim())) {
    body.from_extension = fromExtension.trim();
  }
  return { method: 'POST', path: PBX_ENDPOINTS.calls, body };
}

/** Build the sync request (extensions/recordings/CDR pull); OFF or outbound-only refuses. */
export function buildPbxSyncRequest(state: PbxSettingState | null, reason: string): PbxRequest {
  if (!pbxEnabled(state)) throw new Error('pbx sync refused: pbx_off');
  if (directionOf(state) === 'outbound') throw new Error('pbx sync refused: direction_outbound');
  if (reason.trim().length < 3) throw new Error('pbx sync refused: reason_required');
  return { method: 'POST', path: PBX_ENDPOINTS.sync, body: { reason: reason.trim() } };
}

/**
 * Build the connection-test request for the stored connection. Native SIP
 * is proved server-side by REGISTER + OPTIONS, api mode by the pinned
 * provider GET; the device sends only the reason, never a secret or a
 * draft config.
 */
export function buildPbxTestConnectionRequest(reason: string): PbxRequest {
  if (reason.trim().length < 3) throw new Error('pbx test refused: reason_required');
  return { method: 'POST', path: PBX_ENDPOINTS.testConnection, body: { reason: reason.trim() } };
}

/** Build the native SIP hangup request: CANCEL while ringing, BYE once answered. */
export function buildPbxHangupRequest(callId: string, reason: string): PbxRequest {
  if (!callId.trim()) throw new Error('pbx hangup refused: call_required');
  if (reason.trim().length < 3) throw new Error('pbx hangup refused: reason_required');
  return {
    method: 'POST',
    path: PBX_ENDPOINTS.hangup(callId.trim()),
    body: { reason: reason.trim() },
  };
}

/** Build the full-delete request (config, sealed secret, proof and every local row). */
export function buildPbxDeleteRequest(reason: string): PbxRequest {
  if (reason.trim().length < 3) throw new Error('pbx delete refused: reason_required');
  return { method: 'POST', path: PBX_ENDPOINTS.delete, body: { reason: reason.trim() } };
}

/**
 * One list request with explicit pagination. The page size is the caller's
 * choice (server clamps 1..500); following `next_offset` walks the whole
 * list with no total cap.
 */
export function buildPbxListRequest(
  resource: 'calls' | 'extensions' | 'recordings' | 'cdr',
  limit = 100,
  offset = 0,
): PbxRequest {
  const safeLimit = Math.min(500, Math.max(1, Math.trunc(limit) || 100));
  const safeOffset = Math.max(0, Math.trunc(offset) || 0);
  return {
    method: 'GET',
    path: `${PBX_ENDPOINTS[resource]}?limit=${safeLimit}&offset=${safeOffset}`,
  };
}

export function buildPbxReportRequest(): PbxRequest {
  return { method: 'GET', path: PBX_ENDPOINTS.report };
}

/** The next page request for a list answer, or null when the list is complete. */
export function pbxNextPageRequest<T>(
  resource: 'calls' | 'extensions' | 'recordings' | 'cdr',
  page: PbxPage<T>,
): PbxRequest | null {
  if (page.next_offset === null || page.next_offset === undefined) return null;
  return buildPbxListRequest(resource, page.limit, page.next_offset);
}

/** Build the extension-owner link request (user_id null unlinks). */
export function buildPbxExtensionLinkUserRequest(
  extensionId: string,
  userId: string | null,
  reason: string,
): PbxRequest {
  if (!extensionId.trim()) throw new Error('pbx link refused: extension_required');
  if (reason.trim().length < 3) throw new Error('pbx link refused: reason_required');
  return {
    method: 'POST',
    path: PBX_ENDPOINTS.extensionLinkUser(extensionId.trim()),
    body: { user_id: userId, reason: reason.trim() },
  };
}
