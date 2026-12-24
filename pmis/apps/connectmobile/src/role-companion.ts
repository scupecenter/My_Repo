/**
 * Role-Aware Mobile Companion — native client contract (items 104-117,
 * decision 557, carriers 2 and 3 content).
 *
 * One application on top of the existing Connect Mobile package: no second
 * app and no heavy web editors on the phone. The server decides the single
 * interface from role + permission + scope; the client never offers a free
 * choice that could reveal an unauthorized interface. Every mode is OFF
 * until an admin activates it in the settings engine.
 */

import type { MobileRoleInterfaces } from './settings.js';

export type MobileInterfaceId =
  | 'field_internal'
  | 'contractor_external'
  | 'leaders_reviewers'
  | 'executive';

export type MobileRole =
  | 'SITE_ENG'
  | 'SITE_ENG_CW'
  | 'SITE_ENG_TE'
  | 'FIELD_TEAM_LEADER'
  | 'CONTRACTOR_TEAM_LEADER'
  | 'CW_TL'
  | 'TE_TL'
  | 'QC_GENERAL'
  | 'QA_ASSURANCE'
  | 'PM'
  | 'PMO_MANAGER'
  | 'SPONSOR'
  | 'STEERING'
  | 'STEERING_MEMBER'
  | 'STEERING_CHAIR';

const ROLE_INTERFACE: Readonly<Record<MobileRole, MobileInterfaceId>> = {
  SITE_ENG: 'field_internal',
  SITE_ENG_CW: 'field_internal',
  SITE_ENG_TE: 'field_internal',
  FIELD_TEAM_LEADER: 'field_internal',
  CONTRACTOR_TEAM_LEADER: 'contractor_external',
  CW_TL: 'leaders_reviewers',
  TE_TL: 'leaders_reviewers',
  QC_GENERAL: 'leaders_reviewers',
  QA_ASSURANCE: 'leaders_reviewers',
  PM: 'executive',
  PMO_MANAGER: 'executive',
  SPONSOR: 'executive',
  STEERING: 'executive',
  STEERING_MEMBER: 'executive',
  STEERING_CHAIR: 'executive',
};

/** Settings-engine gates for the companion. All default OFF. */
export interface RoleCompanionSettings {
  fieldInternalEnabled: boolean;
  contractorExternalEnabled: boolean;
  leadersReviewersEnabled: boolean;
  executiveEnabled: boolean;
  offlineEnabled: boolean;
  qcGeofenceEnabled: boolean;
  executivePulseEnabled: boolean;
  /** Short-list page size cap; heavy payloads never reach the phone. */
  maxListItems: number;
}

export const ROLE_COMPANION_DEFAULTS: RoleCompanionSettings = {
  fieldInternalEnabled: false,
  contractorExternalEnabled: false,
  leadersReviewersEnabled: false,
  executiveEnabled: false,
  offlineEnabled: false,
  qcGeofenceEnabled: false,
  executivePulseEnabled: false,
  maxListItems: 25,
};

/**
 * The one settings source is the settings-engine `interfaces` section of
 * the Connect Mobile contract (item 110): this adapter derives the native
 * gates from it, so there is no second settings shape to keep in sync.
 * Offline follows the field/contractor interfaces (reviewer and executive
 * are locked online-only in the contract itself), geofence QC follows the
 * field interface, and the pulse follows the executive interface.
 */
export function roleCompanionSettingsFromInterfaces(
  interfaces: MobileRoleInterfaces,
  maxListItems: number = ROLE_COMPANION_DEFAULTS.maxListItems,
): RoleCompanionSettings {
  return {
    fieldInternalEnabled: interfaces.field.enabled === true,
    contractorExternalEnabled: interfaces.contractor.enabled === true,
    leadersReviewersEnabled: interfaces.reviewer.enabled === true,
    executiveEnabled: interfaces.executive.enabled === true,
    offlineEnabled:
      (interfaces.field.enabled && interfaces.field.offlineEnabled) === true ||
      (interfaces.contractor.enabled && interfaces.contractor.offlineEnabled) === true,
    qcGeofenceEnabled:
      (interfaces.field.enabled && interfaces.field.geofenceQcEnabled) === true,
    executivePulseEnabled:
      (interfaces.executive.enabled && interfaces.executive.executivePulse) === true,
    maxListItems,
  };
}

const INTERFACE_GATE: Readonly<
  Record<MobileInterfaceId, keyof RoleCompanionSettings>
> = {
  field_internal: 'fieldInternalEnabled',
  contractor_external: 'contractorExternalEnabled',
  leaders_reviewers: 'leadersReviewersEnabled',
  executive: 'executiveEnabled',
};

/**
 * Short, light surfaces per interface. Heavy editors (settings-engine
 * editors, role/permission matrix, WBS/Gantt/P6, BOQ, tenders) stay on web
 * and are listed in HEAVY_EDITORS_NEVER_ON_MOBILE so a route guard can
 * refuse them explicitly instead of silently rendering them.
 */
export const INTERFACE_SURFACES: Readonly<
  Record<MobileInterfaceId, readonly string[]>
> = {
  field_internal: [
    'my_tasks',
    'daily_plan',
    'field_registers',
    'photo_capture',
    'attendance',
    'sync_status',
  ],
  contractor_external: [
    'assigned_tasks',
    'submit_progress',
    'photo_capture',
    'documents',
    'sync_status',
  ],
  leaders_reviewers: [
    'review_queue',
    'qc_inspections',
    'approvals',
    'exceptions',
    'sync_status',
  ],
  executive: ['executive_pulse', 'approvals', 'exceptions', 'sync_status'],
};

export const HEAVY_EDITORS_NEVER_ON_MOBILE: readonly string[] = [
  'settings_engine_editor',
  'roles_permission_matrix',
  'wbs_gantt_p6_editor',
  'boq_editor',
  'tenders_editor',
];

export interface MobileSession {
  role: MobileRole;
  /** Company scope for the isolated contractor interface; null otherwise. */
  companyId: string | null;
  /** Assignment scope: the sole visibility source for external users. */
  assignedRecordIds: readonly string[];
  revoked: boolean;
  companySuspended: boolean;
  /** True once the governing PO/WO is closed, stopped or cancelled. */
  workOrderClosed: boolean;
}

export type InterfaceResolution =
  | { ok: true; interfaceId: MobileInterfaceId; surfaces: readonly string[] }
  | {
      ok: false;
      reason:
        | 'revoked'
        | 'company_suspended'
        | 'work_order_closed'
        | 'interface_disabled'
        | 'unknown_role';
    };

/** Resolve the one interface for a session, fail-closed. */
export function resolveInterface(
  session: MobileSession,
  settings: RoleCompanionSettings = ROLE_COMPANION_DEFAULTS,
): InterfaceResolution {
  if (session.revoked) return { ok: false, reason: 'revoked' };
  if (session.companySuspended) {
    return { ok: false, reason: 'company_suspended' };
  }
  if (session.workOrderClosed) {
    return { ok: false, reason: 'work_order_closed' };
  }
  const interfaceId = ROLE_INTERFACE[session.role] as
    | MobileInterfaceId
    | undefined;
  if (!interfaceId) return { ok: false, reason: 'unknown_role' };
  if (settings[INTERFACE_GATE[interfaceId]] !== true) {
    return { ok: false, reason: 'interface_disabled' };
  }
  return { ok: true, interfaceId, surfaces: INTERFACE_SURFACES[interfaceId] };
}

/**
 * Contractor isolation on the client: an external user sees a record only
 * when it is inside the assignment scope of their own company. No
 * assignment means no visibility, even by direct link.
 */
export function contractorCanSee(
  session: MobileSession,
  record: { id: string; companyId: string },
): boolean {
  if (session.role !== 'CONTRACTOR_TEAM_LEADER') return false;
  if (session.revoked || session.companySuspended) return false;
  if (!session.companyId || session.companyId !== record.companyId) {
    return false;
  }
  return session.assignedRecordIds.includes(record.id);
}

/** Cap any list to the short-list budget before rendering. */
export function shortList<T>(
  items: readonly T[],
  settings: RoleCompanionSettings = ROLE_COMPANION_DEFAULTS,
): T[] {
  const cap = Math.max(1, Math.min(settings.maxListItems, 100));
  return items.slice(0, cap);
}

export interface CaptureStamp {
  recordId: string;
  latitude: number;
  longitude: number;
  /** Device timestamp, ISO 8601; the server re-stamps on receipt. */
  capturedAt: string;
}

/** Camera capture is bound to an authorized record with GPS + timestamp. */
export function validateCapture(
  session: MobileSession,
  stamp: CaptureStamp,
  recordCompanyId: string,
): boolean {
  if (session.revoked || session.companySuspended) return false;
  if (
    !Number.isFinite(stamp.latitude) ||
    stamp.latitude < -90 ||
    stamp.latitude > 90 ||
    !Number.isFinite(stamp.longitude) ||
    stamp.longitude < -180 ||
    stamp.longitude > 180
  ) {
    return false;
  }
  if (Number.isNaN(Date.parse(stamp.capturedAt))) return false;
  if (session.role === 'CONTRACTOR_TEAM_LEADER') {
    return contractorCanSee(session, {
      id: stamp.recordId,
      companyId: recordCompanyId,
    });
  }
  return true;
}

/**
 * Offline queue contract: entries are stored encrypted on device by the
 * existing offline store; this module owns the idempotency key and the
 * lock rules so a replayed sync applies each entry exactly once and a
 * revoked/suspended/closed session can never enqueue or flush new work.
 */
export interface OfflineEntry {
  idempotencyKey: string;
  recordId: string;
  companyId: string | null;
  action: string;
  queuedAt: string;
}

export function makeIdempotencyKey(
  deviceId: string,
  recordId: string,
  action: string,
  clientSeq: number,
): string {
  return `${deviceId}:${recordId}:${action}:${clientSeq}`;
}

export type EnqueueDecision =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'offline_disabled'
        | 'locked'
        | 'duplicate'
        | 'outside_assignment';
    };

export function decideEnqueue(
  session: MobileSession,
  settings: RoleCompanionSettings,
  queue: readonly OfflineEntry[],
  entry: OfflineEntry,
): EnqueueDecision {
  if (!settings.offlineEnabled) return { ok: false, reason: 'offline_disabled' };
  if (session.revoked || session.companySuspended || session.workOrderClosed) {
    return { ok: false, reason: 'locked' };
  }
  if (queue.some((q) => q.idempotencyKey === entry.idempotencyKey)) {
    return { ok: false, reason: 'duplicate' };
  }
  if (
    session.role === 'CONTRACTOR_TEAM_LEADER' &&
    !contractorCanSee(session, {
      id: entry.recordId,
      companyId: entry.companyId ?? '',
    })
  ) {
    return { ok: false, reason: 'outside_assignment' };
  }
  return { ok: true };
}

/** Entries that may flush now: none at all once the session is locked. */
export function flushableEntries(
  session: MobileSession,
  queue: readonly OfflineEntry[],
): OfflineEntry[] {
  if (session.revoked || session.companySuspended || session.workOrderClosed) {
    return [];
  }
  const seen = new Set<string>();
  return queue.filter((entry) => {
    if (seen.has(entry.idempotencyKey)) return false;
    seen.add(entry.idempotencyKey);
    return true;
  });
}

/**
 * Push payloads are alert-only: identifiers, never sensitive content.
 * Details are read in-app after authentication and scope checks.
 */
export interface PushAlert {
  kind: 'task' | 'approval' | 'exception' | 'sync';
  recordId: string;
}

export function buildPushAlert(kind: PushAlert['kind'], recordId: string): PushAlert {
  return { kind, recordId };
}

export function pushContainsSensitiveContent(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return true;
  const allowed = new Set(['kind', 'recordId']);
  return Object.keys(payload).some((key) => !allowed.has(key));
}

/**
 * Executive Pulse read model (from the PMO command center, item 116):
 * live light readings only, never hand-written numbers, and sensitive
 * approvals require MFA/step-up before they can be decided on the phone.
 */
export interface ExecutivePulse {
  projectsAtRisk: number;
  approvalsWaiting: number;
  criticalExceptions: number;
  generatedAt: string;
}

export function executivePulseVisible(
  session: MobileSession,
  settings: RoleCompanionSettings,
): boolean {
  if (!settings.executivePulseEnabled) return false;
  const resolved = resolveInterface(session, settings);
  return resolved.ok && resolved.interfaceId === 'executive';
}

export function approvalNeedsStepUp(action: string): boolean {
  return action === 'approve' || action === 'reject' || action === 'override';
}

export function canDecideApproval(input: {
  session: MobileSession;
  settings: RoleCompanionSettings;
  action: string;
  stepUpVerified: boolean;
}): boolean {
  const resolved = resolveInterface(input.session, input.settings);
  if (!resolved.ok) return false;
  if (resolved.interfaceId === 'contractor_external') return false;
  if (approvalNeedsStepUp(input.action) && !input.stepUpVerified) {
    return false;
  }
  return true;
}
