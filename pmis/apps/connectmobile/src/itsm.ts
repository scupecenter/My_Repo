/**
 * Connect Mobile ServiceNow/Zendesk surface (package 54, 999830).
 *
 * The mobile surface of the ITSM connections in the central integration
 * framework, not a second engine: framework doors under
 * `/settings/integrations/connections/{key}/itsm/*` (sync, push,
 * delete-links) plus test/activation/delete and the Report Center report.
 * OFF by default on the server; while off this surface shows the off state
 * and refuses sync/push on the device, and the server refuses again and
 * re-checks admin.settings, direction, the sealed secret and the
 * fingerprint-matched native test on every use door. No secret ever
 * reaches the device: the sealed credential is entered in Settings on the
 * web, is never returned, and the request builders below carry no secret
 * field at all.
 */

export const ITSM_ENDPOINTS = {
  connections: '/settings/integrations/connections',
  templates: '/settings/integrations/connections/templates',
  test: (key: string) => `/settings/integrations/connections/${encodeURIComponent(key)}/test`,
  activation: (key: string) => `/settings/integrations/connections/${encodeURIComponent(key)}/activation`,
  sync: (key: string) => `/settings/integrations/connections/${encodeURIComponent(key)}/itsm/sync`,
  push: (key: string) => `/settings/integrations/connections/${encodeURIComponent(key)}/itsm/push`,
  deleteLinks: (key: string) => `/settings/integrations/connections/${encodeURIComponent(key)}/itsm/delete-links`,
  deleteConnection: (key: string) => `/settings/integrations/connections/${encodeURIComponent(key)}/delete`,
  report: '/reports/ready/itsm_tickets/run',
} as const;

export const ITSM_ROUTE_ID = 'itsm';
export const ITSM_PERMISSION_KEY = 'admin.settings';

export const ITSM_LABELS = {
  en: {
    title: 'ServiceNow / Zendesk tickets', off: 'Off', on: 'On',
    sync: 'Sync tickets now', push: 'Push ticket', create: 'Create',
    update: 'Update', close: 'Close', testConnection: 'Test connection',
    deleteLinks: 'Delete ticket links', deleteConnection: 'Delete connection',
    report: 'Ticket sync report', conflicts: 'Conflicts',
  },
  ar: {
    title: 'تذاكر ServiceNow وZendesk', off: 'مطفأ', on: 'مفعّل',
    sync: 'مزامنة التذاكر الآن', push: 'دفع تذكرة', create: 'إنشاء',
    update: 'تحديث', close: 'إغلاق', testConnection: 'اختبار الاتصال',
    deleteLinks: 'حذف روابط التذاكر', deleteConnection: 'حذف الاتصال',
    report: 'تقرير مزامنة التذاكر', conflicts: 'التعارضات',
  },
} as const;

export type ItsmLanguage = keyof typeof ITSM_LABELS;

/** One framework connection row as the list door returns it (no secret). */
export interface ItsmConnectionState {
  key: string;
  provider: 'servicenow' | 'zendesk' | string;
  enabled: boolean;
  has_secret: boolean;
  config: Record<string, unknown>;
}

export interface ItsmRequest {
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
}

export type ItsmRefusal = 'itsm_off' | 'direction_inbound' | 'direction_outbound'
  | 'reason_required' | 'external_id_required' | 'title_required';

const directionOf = (state: ItsmConnectionState | null): string =>
  typeof state?.config?.direction === 'string' ? state.config.direction : 'two_way';

export function itsmEnabled(state: ItsmConnectionState | null): boolean {
  return state?.enabled === true
    && (state.provider === 'servicenow' || state.provider === 'zendesk');
}

export function evaluateItsmSync(
  state: ItsmConnectionState | null, reason: string,
): { allowed: boolean; refusal?: ItsmRefusal } {
  if (!itsmEnabled(state)) return { allowed: false, refusal: 'itsm_off' };
  if (directionOf(state) === 'outbound') return { allowed: false, refusal: 'direction_outbound' };
  if (reason.trim().length < 3) return { allowed: false, refusal: 'reason_required' };
  return { allowed: true };
}

export function buildItsmSyncRequest(state: ItsmConnectionState | null, reason: string): ItsmRequest {
  const verdict = evaluateItsmSync(state, reason);
  if (!verdict.allowed) throw new Error(`itsm sync refused: ${verdict.refusal}`);
  return { method: 'POST', path: ITSM_ENDPOINTS.sync(state!.key), body: { reason: reason.trim() } };
}

export interface ItsmPushInput {
  action: 'create' | 'update' | 'close';
  external_id?: string;
  title?: string;
  body?: string;
  custom?: Record<string, string | number | boolean>;
  reason: string;
}

export function buildItsmPushRequest(state: ItsmConnectionState | null, input: ItsmPushInput): ItsmRequest {
  if (!itsmEnabled(state)) throw new Error('itsm push refused: itsm_off');
  if (directionOf(state) === 'inbound') throw new Error('itsm push refused: direction_inbound');
  if (input.reason.trim().length < 3) throw new Error('itsm push refused: reason_required');
  if (input.action !== 'create' && !input.external_id?.trim()) {
    throw new Error('itsm push refused: external_id_required');
  }
  if (input.action === 'create' && !input.title?.trim()) {
    throw new Error('itsm push refused: title_required');
  }
  const body: Record<string, unknown> = { action: input.action, reason: input.reason.trim() };
  if (input.external_id?.trim()) body.external_id = input.external_id.trim();
  if (input.title?.trim()) body.title = input.title.trim();
  if (input.body?.trim()) body.body = input.body.trim();
  if (input.custom && Object.keys(input.custom).length) body.custom = input.custom;
  return { method: 'POST', path: ITSM_ENDPOINTS.push(state!.key), body };
}

export function buildItsmTestRequest(key: string, reason: string): ItsmRequest {
  if (reason.trim().length < 3) throw new Error('itsm test refused: reason_required');
  return { method: 'POST', path: ITSM_ENDPOINTS.test(key), body: { reason: reason.trim() } };
}

export function buildItsmDeleteLinksRequest(key: string, reason: string): ItsmRequest {
  if (reason.trim().length < 3) throw new Error('itsm delete-links refused: reason_required');
  return { method: 'POST', path: ITSM_ENDPOINTS.deleteLinks(key), body: { reason: reason.trim() } };
}

/** Full delete: connection, sealed secret and ticket links (local tickets stay). */
export function buildItsmDeleteConnectionRequest(key: string, reason: string): ItsmRequest {
  if (reason.trim().length < 3) throw new Error('itsm delete refused: reason_required');
  return { method: 'POST', path: ITSM_ENDPOINTS.deleteConnection(key), body: { reason: reason.trim() } };
}

export function buildItsmReportRequest(): ItsmRequest {
  return { method: 'POST', path: ITSM_ENDPOINTS.report, body: {} };
}
