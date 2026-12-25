/** O&M steering/authority governance (migration 999720, O&M carrier 1/8). Pure rules; settings om.governance off by default. */
export type OmDecisionKind = "pac" | "fac" | "dlp_extension" | "retention_release" | "capex_approval" | "om_contract_award" | "waiver";
export type OmAuthorityLevel = "pmo" | "steering" | "customer";
export interface OmGovernanceSettings { enabled: boolean; pmo_max_amount: number | null; currency: string | null; always_steering_kinds: OmDecisionKind[]; customer_kinds: OmDecisionKind[] }
export const OM_GOVERNANCE_SEED: OmGovernanceSettings = { enabled: false, pmo_max_amount: null, currency: null, always_steering_kinds: ["fac", "retention_release"], customer_kinds: ["pac", "fac"] };
/** Customer acceptance kinds are decided by the customer party; FAC and
 * retention release always escalate to steering; PMO decides the rest only
 * inside a configured amount tolerance. Disabled settings decide nothing. */
export function resolveOmAuthority(s: OmGovernanceSettings, kind: OmDecisionKind, amount: number | null): OmAuthorityLevel | null {
  if (!s.enabled) return null;
  if (s.customer_kinds.includes(kind)) return "customer";
  if (s.always_steering_kinds.includes(kind)) return "steering";
  if (amount === null || s.pmo_max_amount === null || amount > s.pmo_max_amount) return "steering";
  return "pmo";
}
export function canDecideOm(requestedBy: string | null, decidedBy: string | null): boolean {
  return !!decidedBy && requestedBy !== decidedBy;
}
