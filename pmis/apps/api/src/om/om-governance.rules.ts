/** O&M governance kinds (migration 999720, O&M carrier 1/8). Activation
 * switch only: decisions enter steering_* through steering_route_proposal
 * and resolve through governance.authority_matrix. No parallel resolver,
 * no om_governance_decisions table. */
export type OmDecisionKind = "pac" | "fac" | "dlp_extension" | "retention_release" | "capex_approval" | "om_contract_award" | "waiver";
export const OM_DECISION_KINDS: readonly OmDecisionKind[] = ["pac", "fac", "dlp_extension", "retention_release", "capex_approval", "om_contract_award", "waiver"];
export interface OmGovernanceSettings { enabled: boolean }
export const OM_GOVERNANCE_SEED: OmGovernanceSettings = { enabled: false };
export interface OmSteeringProposalInput {
  kind: OmDecisionKind; projectId: string; title: string;
  amount?: number | null; currency?: string | null;
  scheduleDeltaDays?: number | null;
  contractId?: string | null; customerEvidence?: unknown;
  idempotencyKey: string;
}
export function isOmDecisionKind(kind: string): kind is OmDecisionKind {
  return (OM_DECISION_KINDS as readonly string[]).includes(kind);
}
/** Build the one steering_route_proposal body; null while the switch is
 * off. Customer acceptance travels as pinned steering evidence, never a
 * second decision record; the contract identity rides gate_ref. */
export function buildOmSteeringProposal(s: OmGovernanceSettings, input: OmSteeringProposalInput): Record<string, unknown> | null {
  if (!s.enabled) return null;
  const evidenceText = JSON.stringify({ om_kind: input.kind, contract_id: input.contractId ?? null,
    customer_acceptance: input.customerEvidence ?? null });
  return {
    kind: input.kind, project_id: input.projectId, title: input.title,
    amount: input.amount ?? null, currency: input.currency ?? null,
    schedule_delta_days: input.scheduleDeltaDays ?? null,
    gate_ref: input.contractId ? `om_contract:${input.contractId}` : null,
    summary: `O&M ${input.kind} decision routed through steering_* and governance.authority_matrix.`,
    evidence: [{ kind: "other", ref: `om:${input.kind}:${input.idempotencyKey}`,
      ref_kind: "om_governance", title: input.title, content_text: evidenceText }],
    idempotency_key: input.idempotencyKey,
  };
}
export function canDecideOm(requestedBy: string | null, decidedBy: string | null): boolean {
  return !!decidedBy && requestedBy !== decidedBy;
}
