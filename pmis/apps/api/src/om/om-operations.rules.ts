/** O&M operations (999741, PR5): pure rules shared by the service and tests. */

export const OM_KINDS = ['PM', 'CM', 'EM'] as const;
export const OM_DOMAINS = ['site_hub', 'grid_power', 'optical_fiber', 'other'] as const;
export const OM_SEVERITIES = ['critical', 'major', 'minor'] as const;
export const OM_STATUSES = [
  'reported', 'assigned', 'dispatched', 'in_progress', 'restored', 'closed', 'cancelled',
] as const;
export const OM_ACTIONS = ['assign', 'dispatch', 'start', 'restore', 'close', 'cancel'] as const;

/** Every platform service under the same FORCE RLS + custody + project scope. */
export const OM_PLATFORM_SERVICES = [
  'notifications', 'reports', 'exports', 'rules', 'automation', 'search', 'audit',
  'documents', 'integrations', 'ai', 'ask', 'connect', 'report_center', 'om_operations',
] as const;

export type OmKind = (typeof OM_KINDS)[number];
export type OmStatus = (typeof OM_STATUSES)[number];
export type OmAction = (typeof OM_ACTIONS)[number];

const NEXT: Record<OmAction, Partial<Record<OmStatus, OmStatus>>> = {
  assign: { reported: 'assigned' },
  dispatch: { reported: 'dispatched', assigned: 'dispatched' },
  start: { dispatched: 'in_progress' },
  restore: { dispatched: 'restored', in_progress: 'restored' },
  close: { restored: 'closed' },
  cancel: { reported: 'cancelled', assigned: 'cancelled' },
};

export function omNextStatus(action: OmAction, status: OmStatus): OmStatus | null {
  return NEXT[action][status] ?? null;
}

export interface OmSlaHours { response: number; restore: number }

export const OM_SLA_DEFAULTS: Record<OmKind, OmSlaHours> = {
  PM: { response: 24, restore: 72 },
  CM: { response: 8, restore: 48 },
  EM: { response: 1, restore: 8 },
};

export function omSlaValid(sla: Record<string, OmSlaHours>): boolean {
  return OM_KINDS.every((k) => {
    const v = sla[k];
    return !!v && v.response > 0 && v.restore >= v.response;
  });
}

/** Breach is derived from stamps, never hand-written. Cancelled never breaches restore. */
export function omSlaBreached(
  dueIso: string, doneIso: string | null, nowIso: string, status: OmStatus,
): boolean {
  if (status === 'cancelled') return false;
  return Date.parse(doneIso ?? nowIso) > Date.parse(dueIso);
}

/** Dispatch is impossible without the full custody scope. */
export function omDispatchScopeComplete(
  contractorRecordId: string | null, custodyHolderId: string | null,
): boolean {
  return !!contractorRecordId && !!custodyHolderId;
}

/** AI may propose only; execution stays with a person, always. */
export const OM_AI_CAN_EXECUTE = false as const;
