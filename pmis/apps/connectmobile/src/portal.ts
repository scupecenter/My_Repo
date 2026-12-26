/**
 * Contractors/vendors portal workspace on the existing Android/iOS shell
 * (carrier 2, migration 12730): the same one workspace as web, routed by the
 * account's company binding (one sign-in, no internal/external selector, no
 * second app). Only the started tasks/PO/WO a live assignment opens for
 * this user (company membership alone shows nothing); actual/forecast proposals enter
 * internal approval and never move baseline; documents/photos go through the
 * existing documents engine (scan quarantine, EXIF/GPS, versions, hash,
 * signed links refused after suspension).
 *
 * Offline: date proposals and document uploads may queue in the existing
 * sync queue, but the queue is NOT flushed after the company/member is
 * suspended or the named PO/WO has ended. The shell asks the server
 * (POST /portal/offline/flush-check) before a flush and keeps refused
 * actions as attention with the reason; every write door re-checks the same
 * rules server-side, so a forged flush still fails.
 */
import { canQueueOffline, type ConnectMobileAction } from './sync.js';

export interface PortalIdentity {
  party_id: string;
  party_name: string;
  role: 'member' | 'company_admin';
  member_status: 'active' | 'suspended';
  company_suspended: boolean;
  portal_enabled: boolean;
}

export interface PortalSwitches {
  enabled: boolean;
  tasks_enabled: boolean;
  date_proposals_enabled: boolean;
  documents_enabled: boolean;
  related_enabled: boolean;
  offline_enabled: boolean;
  signed_links_enabled: boolean;
  ipc_enabled: boolean;
  rfi_enabled: boolean;
  submittal_enabled: boolean;
}

/** Queue kinds of the portal workspace (approvals themselves stay online-only). */
export const PORTAL_QUEUE_KINDS = ['portal_date_proposal', 'portal_document_upload'] as const;
export type PortalQueueKind = (typeof PORTAL_QUEUE_KINDS)[number];

export function portalCanQueue(kind: string, switches: PortalSwitches): boolean {
  if (!switches.enabled || !switches.offline_enabled) return false;
  if (!(PORTAL_QUEUE_KINDS as readonly string[]).includes(kind)) return false;
  return canQueueOffline(kind);
}

export type PortalFlushRefusal =
  | 'portal_off' | 'member_suspended' | 'company_suspended' | 'po_wo_ended' | 'not_a_member'
  | 'no_active_assignment';

export interface PortalFlushState {
  switches: PortalSwitches;
  identity: PortalIdentity | null;
  /** End date (YYYY-MM-DD) of the PO/WO the queued action names, if known. */
  poWoEndedOn?: string | null;
  /** Whether a live assignment with work actually started covers this user,
   * when the shell knows it; undefined = the server flush-check decides. */
  hasActiveAssignment?: boolean;
  today: string;
}

/**
 * The local flush decision, mirroring the server door portal_flush_guard:
 * after a suspension or a PO/WO end the queue is not flushed; the action
 * stays queued as attention with this reason, never silently dropped.
 */
export function portalFlushDecision(
  state: PortalFlushState,
): { allowed: true } | { allowed: false; reason: PortalFlushRefusal } {
  if (!state.switches.enabled || !state.switches.offline_enabled) return { allowed: false, reason: 'portal_off' };
  if (!state.identity) return { allowed: false, reason: 'not_a_member' };
  if (state.identity.member_status !== 'active') return { allowed: false, reason: 'member_suspended' };
  if (state.identity.company_suspended) return { allowed: false, reason: 'company_suspended' };
  if (state.hasActiveAssignment === false) return { allowed: false, reason: 'no_active_assignment' };
  if (state.poWoEndedOn && state.poWoEndedOn < state.today) return { allowed: false, reason: 'po_wo_ended' };
  return { allowed: true };
}

/** Mark every queued portal action attention with the refusal, in place order. */
export function holdPortalQueue(
  actions: ConnectMobileAction[],
  reason: PortalFlushRefusal,
): ConnectMobileAction[] {
  return actions.map((a) =>
    (PORTAL_QUEUE_KINDS as readonly string[]).includes(a.kind) && a.state === 'waiting'
      ? { ...a, state: 'attention' as const, reason, message: `Not sent: ${reason.replace(/_/g, ' ')}.` }
      : a,
  );
}

/** The shell routes a bound account to the workspace; staff never see it. */
export function portalRoute(identity: PortalIdentity | null): '/portal' | null {
  return identity ? '/portal' : null;
}
