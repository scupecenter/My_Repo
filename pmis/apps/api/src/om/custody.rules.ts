/**
 * O&M/ALM PR2 (migration 999721): Site Hub hierarchy + append-only custody.
 * Pure rules mirroring the database doors; the doors decide everything
 * (project membership, sites view/edit/view_audit, customer type, cycle,
 * depth, append-only, FORCE RLS). project_id is never changed here and no
 * parallel table/engine exists. AI is proposal-only: can_execute=false.
 */
export const NODE_CLASSES = ['root', 'branch', 'site', 'sub_site'] as const;
export type NodeClass = (typeof NODE_CLASSES)[number];
export const CUSTODY_PHASES = ['DELIVERY', 'OM', 'HANDED_BACK'] as const;
export type CustodyPhase = (typeof CUSTODY_PHASES)[number];
export const CUSTODY_VERIFICATIONS = ['LEGACY_UNVERIFIED', 'VERIFIED', 'DISPUTED'] as const;
export type CustodyVerification = (typeof CUSTODY_VERIFICATIONS)[number];
export const DEFAULT_DISCIPLINES = [
  'all', 'civil', 'te', 'power', 'fiber', 'rf', 'mw', 'ip', 'facilities',
] as const;

/** AI may review hierarchy/custody and propose; it never executes (HITL). */
export const OM_CUSTODY_AI = {
  capability: 'om_custody_review', can_execute: false, approval: 'human',
} as const;

export interface HierarchyInput {
  site_id: string;
  parent_site_id?: string | null;
  node_class?: NodeClass | null;
  customer_id?: string | null;
  verify?: boolean;
}

/** Closed-vocabulary hierarchy shape; null means the door may judge it. */
export function hierarchyShapeError(input: HierarchyInput): string | null {
  const parent = input.parent_site_id ?? null;
  if (parent !== null && parent === input.site_id) return 'self_parent';
  const nodeClass = input.node_class ?? (parent === null ? 'root' : 'site');
  if (!(NODE_CLASSES as readonly string[]).includes(nodeClass)) return 'node_class';
  if (parent === null && nodeClass !== 'root') return 'root_without_parent';
  if (parent !== null && nodeClass === 'root') return 'root_with_parent';
  if (input.verify && parent === null && !input.customer_id) return 'customer_required_at_root';
  return null;
}

export interface CustodyInput {
  discipline?: string;
  contract_owner_party_id?: string | null;
  operational_custody_party_id?: string | null;
  custody_phase?: CustodyPhase;
  verification?: CustodyVerification;
  evidence_ref?: string | null;
}

/** Custody shape: OM phase names its operational party and (by default) evidence. */
export function custodyShapeError(
  input: CustodyInput,
  disciplines: readonly string[] = DEFAULT_DISCIPLINES,
  requireEvidence = true,
): string | null {
  const discipline = (input.discipline ?? 'all').trim() || 'all';
  if (!disciplines.includes(discipline)) return 'discipline';
  const phase = input.custody_phase ?? 'DELIVERY';
  if (!(CUSTODY_PHASES as readonly string[]).includes(phase)) return 'custody_phase';
  const verification = input.verification ?? 'LEGACY_UNVERIFIED';
  if (!(CUSTODY_VERIFICATIONS as readonly string[]).includes(verification)) return 'verification';
  if (phase === 'OM' && !input.operational_custody_party_id) return 'operational_custody_required';
  if (phase === 'OM' && requireEvidence && !(input.evidence_ref ?? '').trim()) {
    return 'evidence_required';
  }
  return null;
}

/** Latest row per (site_id, discipline) is the current state; ties by seq. */
export function latestCustody<T extends { discipline: string; effective_at: string; seq: number }>(
  rows: T[],
  discipline: string,
): T | null {
  const mine = rows.filter((r) => r.discipline === discipline);
  if (mine.length === 0) return null;
  return mine.reduce((best, r) => (
    r.effective_at > best.effective_at
    || (r.effective_at === best.effective_at && r.seq > best.seq) ? r : best
  ));
}

/** A dynamic OM_* role/profile may never carry admin or break-glass power. */
export function omEscalationForbidden(input: {
  code: string;
  all_regions?: boolean;
  all_modules?: boolean;
  actions?: string[];
  modules?: string[];
}): boolean {
  if (!input.code.startsWith('OM_')) return false;
  if (input.all_regions || input.all_modules) return true;
  const actions = input.actions ?? [];
  if (actions.some((a) => ['administer', 'manage_users', 'view_security_log'].includes(a))) {
    return true;
  }
  return (input.modules ?? []).some((m) => m === 'admin' || m.startsWith('admin.'));
}
