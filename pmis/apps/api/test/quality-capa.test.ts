import { describe, expect, it } from "vitest";
import { blockingNcrs, capaClosureErrors, capaClosureErrorsFor, capaDueDate, conditionalPassErrors, failureEventKey, openConditions, qualityCapaSettings, reinspectionGate, severityOpensNcr } from "../src/registers/quality-capa.rules";

describe("quality failure / CAPA effectiveness (PLC-022/078/132)", () => {
  it("does not duplicate a failure event: pending or passed follow-up blocks a new one", () => {
    expect(reinspectionGate([{ code: "QC-1-R1", result: "Pending", state: "entry" }]))
      .toMatchObject({ allowed: false, code: "reinspection_pending" });
    expect(reinspectionGate([{ code: "QC-1-R1", result: "Pass", state: "approved" }]))
      .toMatchObject({ allowed: false, code: "failure_already_closed" });
    expect(reinspectionGate([{ code: "QC-1-R1", result: "Fail", state: "approved" }]))
      .toMatchObject({ allowed: true, next_round: 2 });
    expect(reinspectionGate([])).toMatchObject({ allowed: true, next_round: 1 });
  });
  it("does not close an action before evidence, passed retest and an independent reviewer", () => {
    const base = { action_owner_id: "owner", raised_by_id: "raiser", reviewer_id: "reviewer",
      evidence_refs: ["photo-42"], retest: { record_code: "QC-1-R1", result: "Pass", state: "approved" },
      effectiveness_check: "No repeat failure in 30 days", effectiveness_due_date: "2027-01-01", today: "2027-01-02" };
    expect(capaClosureErrors(base)).toEqual([]);
    expect(capaClosureErrors({ ...base, evidence_refs: [] })).toEqual(["evidence_required"]);
    expect(capaClosureErrors({ ...base, retest: null })).toEqual(["retest_required"]);
    expect(capaClosureErrors({ ...base, retest: { record_code: "QC-1-R1", result: "Fail", state: "approved" } }))
      .toEqual(["retest_not_passed"]);
    expect(capaClosureErrors({ ...base, reviewer_id: "owner" })).toEqual(["reviewer_not_independent"]);
    expect(capaClosureErrors({ ...base, reviewer_id: "raiser" })).toEqual(["reviewer_not_independent"]);
    expect(capaClosureErrors({ ...base, today: "2026-12-20" })).toEqual(["effectiveness_not_due"]);
  });
  it("keeps conditional-pass conditions owned, dated and visible until evidenced closure", () => {
    const conds = [
      { key: "c1", owner_id: "u1", due_date: "2027-02-01", closure_evidence: null, closed: false },
      { key: "c2", owner_id: null, due_date: null, closure_evidence: null, closed: true },
    ];
    expect(openConditions(conds)).toEqual(["c1"]);
    expect(conditionalPassErrors(conds)).toEqual([
      "condition_owner_required:c2", "condition_due_date_required:c2", "condition_evidence_required:c2"]);
  });
  it("settings drive severity, SLA, blocking and independence (11990)", () => {
    const s = qualityCapaSettings(undefined);
    expect(severityOpensNcr(s, "Major")).toBe(true);
    expect(severityOpensNcr(s, "Minor")).toBe(false);
    expect(capaDueDate(s, "Critical", "2026-12-14")).toBe("2026-12-21");
    expect(failureEventKey("QC-1")).toBe("quality-failure:QC-1");
    expect(blockingNcrs(s, [
      { code: "QC-1-NCR", severity: "Critical", status: "Open", state: "approved" },
      { code: "QC-2-NCR", severity: "Critical", status: "Verified", state: "approved" },
      { code: "QC-3-NCR", severity: "Major", status: "Open", state: "entry" },
    ])).toEqual(["QC-1-NCR"]);
    expect(blockingNcrs({ ...s, critical_blocks_acceptance: false },
      [{ code: "QC-1-NCR", severity: "Critical", status: "Open", state: "approved" }])).toEqual([]);
    const c = { action_owner_id: "owner", raised_by_id: "raiser", reviewer_id: "owner",
      evidence_refs: ["photo-1"], retest: null, effectiveness_check: "watch 30d",
      effectiveness_due_date: null, today: "2026-12-14" };
    expect(capaClosureErrorsFor(s, c)).toEqual(["retest_required", "reviewer_not_independent"]);
    expect(capaClosureErrorsFor({ ...s, independent_reviewer: false, recheck_required: false }, c)).toEqual([]);
  });
});
