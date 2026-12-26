import { describe, expect, it } from "vitest";
import { OM_DECISION_KINDS, OM_GOVERNANCE_SEED, buildOmSteeringProposal, canDecideOm, isOmDecisionKind } from "../src/om/om-governance.rules";
import { AUTHORITY_DECISION_KINDS, DEFAULT_AUTHORITY_MATRIX, authorityMatrixErrors, resolveAuthority } from "../src/pmo-governance/authority-matrix.rules";
import { SUBMISSION_KINDS } from "../src/steering-committee/steering-committee.rules";
describe("O&M governance unified (999720)", () => {
  it("is an OFF activation switch and routes nothing while off", () => {
    expect(OM_GOVERNANCE_SEED).toEqual({ enabled: false });
    expect(buildOmSteeringProposal(OM_GOVERNANCE_SEED, { kind: "fac", projectId: "p1", title: "FAC", idempotencyKey: "k1" })).toBeNull();
  });
  it("builds one steering proposal with pinned evidence for every O&M kind", () => {
    expect(OM_DECISION_KINDS).toHaveLength(7);
    for (const kind of OM_DECISION_KINDS) {
      expect(isOmDecisionKind(kind)).toBe(true);
      expect(SUBMISSION_KINDS).toContain(kind);
      expect(AUTHORITY_DECISION_KINDS).toContain(kind);
      const body = buildOmSteeringProposal({ enabled: true }, { kind, projectId: "p1", title: kind, amount: 10, currency: "LYD", contractId: "c1", customerEvidence: { signed: true }, idempotencyKey: `k-${kind}` });
      expect(body).toMatchObject({ kind, project_id: "p1", gate_ref: "om_contract:c1" });
      const ev = (body as { evidence: { content_text: string }[] }).evidence;
      expect(ev).toHaveLength(1);
      expect(JSON.parse(ev[0]?.content_text ?? "{}")).toMatchObject({ om_kind: kind, customer_acceptance: { signed: true } });
    }
    expect(isOmDecisionKind("gate")).toBe(false);
  });
  it("authority matrix carries O&M rows and resolves FAC to committee", () => {
    expect(authorityMatrixErrors(DEFAULT_AUTHORITY_MATRIX)).toEqual([]);
    const on = { ...DEFAULT_AUTHORITY_MATRIX, enabled: true };
    expect(resolveAuthority(on, { kind: "fac", amount: 1, currency: "LYD" }).route).toBe("steering_committee");
    expect(resolveAuthority(on, { kind: "dlp_extension", schedule_delta_days: 7 }).route).toBe("pmo");
    expect(resolveAuthority(on, { kind: "dlp_extension", schedule_delta_days: 30 }).route).toBe("steering_committee");
  });
  it("never lets the requester decide", () => {
    expect(canDecideOm("u1", "u1")).toBe(false);
    expect(canDecideOm("u1", "u2")).toBe(true);
    expect(canDecideOm("u1", null)).toBe(false);
  });
});
