import { describe, expect, it } from "vitest";
import {
  GATE_ASSURANCE_SETTINGS,
  assuranceCoverage,
  assuranceErrors,
  decisionErrors,
  evidencePackCheck,
  gateAnalytics,
  type DecisionRecord,
} from "../src/pmo-governance/gate-assurance.rules";

describe("gate assurance and decision register (11620)", () => {
  it("is off by default with bilingual labels", () => {
    expect(GATE_ASSURANCE_SETTINGS.enabled).toBe(false);
    expect(GATE_ASSURANCE_SETTINGS.labels.ar).toBeTruthy();
  });
  it("enforces independent assurance and named conditions", () => {
    const base = { gate_key: "g1", criterion_key: "c1", submitted_by: "u1", assured_by: "u2", assured_at: "2026-12-01", outcome: "assured" as const, conditions: null };
    expect(assuranceErrors(base)).toEqual([]);
    expect(assuranceErrors({ ...base, assured_by: "u1" })).toContain("assurer_must_be_independent");
    expect(assuranceErrors({ ...base, outcome: "assured_with_conditions" })).toContain("conditions_required");
    const cov = assuranceCoverage([base, { ...base, criterion_key: "c2", assured_at: "2026-01-01" }, { ...base, criterion_key: "c3", outcome: "not_assured" }], "2026-12-13");
    expect(cov).toMatchObject({ total: 3, assured: 1, expired: ["c2"], not_assured: ["c3"] });
  });
  it("one decision shape, gate analytics and evidence pack completeness", () => {
    const d: DecisionRecord = { id: "1", kind: "gate", subject_key: "g1", decided_by: "u9", decided_at: "2026-12-01T00:00:00Z", outcome: "approved", rationale: "Evidence complete and assured", evidence_links: ["doc:1"], conditions: null };
    expect(decisionErrors(d)).toEqual([]);
    expect(decisionErrors({ ...d, evidence_links: [] })).toContain("evidence_link_required");
    const a = gateAnalytics([d, { ...d, id: "2", outcome: "approved_with_conditions", conditions: "Close snags" }, { ...d, id: "3", outcome: "rejected" }, { ...d, id: "4", kind: "waiver" }]);
    expect(a).toMatchObject({ total: 3, approved: 1, approved_with_conditions: 1, rejected: 1, pass_rate_pct: 66.67 });
    expect(a.by_kind).toEqual({ gate: 3, waiver: 1 });
    const pack = evidencePackCheck([
      { key: "test_report", required: true, present: true, hash: "abc" },
      { key: "photos", required: true, present: true, hash: null },
      { key: "handover", required: true, present: false, hash: null },
      { key: "extra", required: false, present: false, hash: null },
    ]);
    expect(pack).toEqual({ complete: false, missing: ["handover"], unhashed: ["photos"], completeness_pct: 33.33 });
  });
});
