/**
 * Server-side authorization rules for the Role-Aware Mobile Companion
 * (items 104-117, decision 557, carriers 2 and 3 content).
 *
 * The phone is never trusted: interface routing, contractor isolation,
 * offline locking, executive step-up and push sanitization are decided
 * here from the authenticated principal and the settings engine. Events
 * go through the existing Outbox with a dedupe key; there is no
 * mobile-specific cron and no side path around audit.
 */

export type MobileInterfaceId =
  | 'field_internal'
  | 'contractor_external'
  | 'leaders_reviewers'
  | 'executive';

export interface MobilePrincipal {
  userId: string;
  roles: readonly string[];
  companyId: string | null;
  assignedRecordIds: readonly string[];
  revoked: boolean;
  companySuspended: boolean;
  /** A System Admin with no narrower mobile role resolves to executive. */
  isSystemAdmin?: boolean;
}

const ROLE_TO_INTERFACE: Readonly<Record<string, MobileInterfaceId>> = {
  SITE_ENG: 'field_internal',
  SITE_ENG_CW: 'field_internal',
  SITE_ENG_TE: 'field_internal',
  FIELD_TEAM_LEADER: 'field_internal',
  CONTRACTOR_TEAM_LEADER: 'contractor_external',
  GUEST: 'contractor_external',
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

/**
 * Most restrictive interface wins when a principal holds several roles:
 * an external contractor identity can never be widened by an internal
 * role on the same account, and executive is only reached by principals
 * with no narrower mobile interface.
 */
const RESTRICTIVENESS: readonly MobileInterfaceId[] = [
  'contractor_external',
  'field_internal',
  'leaders_reviewers',
  'executive',
];

/**
 * Role codes outside the exact decision-557 list still resolve on the
 * server, never in the shell alone: the same families the shell used to
 * guess from (field trades, QC/QA reviewers, contractor/vendor, steering
 * and executive titles), checked most-restrictive first inside one code
 * so an ambiguous code can never widen its holder.
 */
function heuristicInterface(role: string): MobileInterfaceId | null {
  const code = role.toUpperCase();
  const has = (...needles: string[]) =>
    needles.some((n) => code.includes(n));
  if (has('CONTRACTOR', 'VENDOR', 'SUBCONTRACTOR')) {
    return 'contractor_external';
  }
  if (has('FIELD', 'TECHNICIAN', 'RIGGER', 'INSTALLER', 'SITE_TEAM')) {
    return 'field_internal';
  }
  if (has('REVIEWER', 'APPROVER', 'QC', 'QA_', 'QUALITY')) {
    return 'leaders_reviewers';
  }
  if (
    has('EXECUTIVE', 'STEERING', 'DIRECTOR', 'CEO', 'COO', 'PMO_HEAD', 'HEAD_OF_PMO')
  ) {
    return 'executive';
  }
  return null;
}

export function interfaceForPrincipal(
  principal: MobilePrincipal,
): MobileInterfaceId | null {
  if (principal.revoked || principal.companySuspended) return null;
  const held = new Set<MobileInterfaceId>();
  for (const role of principal.roles) {
    const mapped =
      ROLE_TO_INTERFACE[role.toUpperCase()] ?? heuristicInterface(role);
    if (mapped) held.add(mapped);
  }
  if (principal.isSystemAdmin) held.add('executive');
  for (const candidate of RESTRICTIVENESS) {
    if (held.has(candidate)) return candidate;
  }
  return null;
}

export interface RecordScope {
  id: string;
  companyId: string | null;
  workOrderClosed: boolean;
}

export type AccessDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | 'revoked'
        | 'company_suspended'
        | 'no_mobile_interface'
        | 'outside_company'
        | 'outside_assignment'
        | 'work_order_closed';
    };

/**
 * Read/write gate for one record from the mobile surface. Company
 * isolation binds company records (companyId set by the server from the
 * record itself, never from a client claim): a contractor reaches only
 * their own company's assigned records. A personal record
 * (companyId null -- the caller's own notification or device row, which
 * the database door already scopes to the actor) carries no company to
 * isolate, so any principal the server resolved to a mobile interface
 * may reach it, and a principal with no interface reaches nothing.
 */
export function authorizeMobileRecord(
  principal: MobilePrincipal,
  record: RecordScope,
  mode: 'read' | 'write',
): AccessDecision {
  if (principal.revoked) return { allowed: false, reason: 'revoked' };
  if (principal.companySuspended) {
    return { allowed: false, reason: 'company_suspended' };
  }
  const interfaceId = interfaceForPrincipal(principal);
  if (!interfaceId) return { allowed: false, reason: 'no_mobile_interface' };
  if (interfaceId === 'contractor_external' && record.companyId !== null) {
    if (!principal.companyId || principal.companyId !== record.companyId) {
      return { allowed: false, reason: 'outside_company' };
    }
    if (!principal.assignedRecordIds.includes(record.id)) {
      return { allowed: false, reason: 'outside_assignment' };
    }
  }
  if (mode === 'write' && record.workOrderClosed) {
    return { allowed: false, reason: 'work_order_closed' };
  }
  return { allowed: true };
}

/**
 * Offline sync admission: the idempotency key is checked against keys
 * already applied for this principal, so a replayed queue applies each
 * entry exactly once. A locked principal applies nothing.
 */
export function admitOfflineEntry(input: {
  principal: MobilePrincipal;
  record: RecordScope;
  idempotencyKey: string;
  appliedKeys: ReadonlySet<string>;
}): AccessDecision | { allowed: false; reason: 'duplicate' } {
  if (input.appliedKeys.has(input.idempotencyKey)) {
    return { allowed: false, reason: 'duplicate' };
  }
  return authorizeMobileRecord(input.principal, input.record, 'write');
}

/** Sensitive executive decisions require a fresh MFA/step-up proof. */
export function authorizeExecutiveDecision(input: {
  principal: MobilePrincipal;
  action: string;
  stepUpVerifiedAt: string | null;
  now: string;
  stepUpMaxAgeMinutes: number;
}): boolean {
  if (interfaceForPrincipal(input.principal) !== 'executive') return false;
  if (!['approve', 'reject', 'override'].includes(input.action)) return true;
  if (!input.stepUpVerifiedAt) return false;
  const ageMs = Date.parse(input.now) - Date.parse(input.stepUpVerifiedAt);
  return ageMs >= 0 && ageMs <= input.stepUpMaxAgeMinutes * 60_000;
}

/** QC geofence check, enforced only when the settings gate is on. */
export function withinQcGeofence(input: {
  enabled: boolean;
  latitude: number;
  longitude: number;
  siteLatitude: number;
  siteLongitude: number;
  radiusMeters: number;
}): boolean {
  if (!input.enabled) return true;
  const earthRadius = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(input.latitude - input.siteLatitude);
  const dLon = toRad(input.longitude - input.siteLongitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(input.siteLatitude)) *
      Math.cos(toRad(input.latitude)) *
      Math.sin(dLon / 2) ** 2;
  const distance = 2 * earthRadius * Math.asin(Math.sqrt(a));
  return distance <= input.radiusMeters;
}

/**
 * Outbox event names for companion automation (routing, notification,
 * conflict, lock). Delivery, retry and DLQ stay with the existing Outbox
 * engine; the dedupe key makes re-emission safe.
 */
export const MOBILE_COMPANION_EVENTS = [
  'mobile.interface.routed',
  'mobile.offline.applied',
  'mobile.offline.conflict',
  'mobile.session.locked',
  'mobile.approval.decided',
  'mobile.push.alerted',
] as const;

export type MobileCompanionEvent = (typeof MOBILE_COMPANION_EVENTS)[number];

export function outboxDedupeKey(
  event: MobileCompanionEvent,
  recordId: string,
  idempotencyKey: string,
): string {
  return `${event}:${recordId}:${idempotencyKey}`;
}

/**
 * Push payloads leaving the server carry identifiers only (item 109):
 * the kind must be a bare code and the record a bare identifier, so no
 * title, amount, name or other record content can ride in either field
 * even if a caller (or a stored notification kind) carries one. Anything
 * else collapses to the neutral sync kind / empty identifier, and the
 * details are read after opening the app, authenticated and authorized.
 */
const PUSH_KIND = /^[a-z][a-z0-9_.-]{0,63}$/;
const PUSH_RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
export function sanitizePushPayload(payload: Record<string, unknown>): {
  kind: string;
  recordId: string;
} {
  return {
    kind:
      typeof payload.kind === 'string' && PUSH_KIND.test(payload.kind)
        ? payload.kind
        : 'sync',
    recordId:
      typeof payload.recordId === 'string' &&
      PUSH_RECORD_ID.test(payload.recordId)
        ? payload.recordId
        : '',
  };
}

/** The settings-contract key carrying each server-resolved interface. */
export const MOBILE_INTERFACE_SETTINGS_KEY: Readonly<
  Record<MobileInterfaceId, string>
> = {
  field_internal: 'field',
  contractor_external: 'contractor',
  leaders_reviewers: 'reviewer',
  executive: 'executive',
};

/**
 * Enforcement for the interface read (items 105, 113): the server
 * resolves the employee's interface from their active role assignments
 * and answers with that one interface's configuration only. A field
 * employee never receives the reviewer or executive configuration, a
 * guest never receives a staff configuration, and a principal with no
 * mobile interface receives none of them -- higher-role data is refused
 * here, not merely hidden by the shell.
 */
export function narrowInterfacesForPrincipal(
  interfaces: Record<string, unknown>,
  interfaceId: MobileInterfaceId | null,
): Record<string, unknown> {
  if (!interfaceId) return {};
  const key = MOBILE_INTERFACE_SETTINGS_KEY[interfaceId];
  const value = interfaces[key];
  return {
    [key]: value !== null && typeof value === 'object' ? value : {},
  };
}
