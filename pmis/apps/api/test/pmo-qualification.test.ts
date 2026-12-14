import { describe, expect, it } from "vitest";
import { eligibleAlternatives, expiryWarning, preAssignmentWarning, qualificationEligibility } from "../src/pmo-allocation/qualification.rules";

const on = { qualification_guard_enabled: true, critical_skill_codes: ["rf_rigging"], qualification_warn_days: 30 };
const span = { skill_code: "rf_rigging", start_date: "2027-01-04", end_date: "2027-01-29" };

describe("qualification eligibility (PLC-078/099)", () => {
  it("refuses an expired qualification on critical work", () => {
    const v = qualificationEligibility({ ...span, settings: on, competencies: [
      { competency: "rf_rigging", level: "Advanced", assessed_date: "2025-01-01", expiry_date: "2026-12-31" }] });
    expect(v).toMatchObject({ critical: true, eligible: false, status: "expired" });
    expect(v.errors).toEqual(["qualification_expired:rf_rigging"]);
  });
  it("refuses a missing qualification and a qualification expiring mid-span", () => {
    expect(qualificationEligibility({ ...span, settings: on, competencies: [] }).status).toBe("missing");
    expect(qualificationEligibility({ ...span, settings: on, competencies: [
      { competency: "RF_RIGGING", level: "Practitioner", assessed_date: "2026-01-01", expiry_date: "2027-01-15" }] })
      .eligible).toBe(false);
  });
  it("allows a valid qualification, warns when expiry is near, and stays off by default", () => {
    const ok = qualificationEligibility({ ...span, settings: on, competencies: [
      { competency: "rf_rigging", level: "Advanced", assessed_date: "2026-01-01", expiry_date: "2027-02-20" }] });
    expect(ok).toMatchObject({ eligible: true, status: "expiring_soon", valid_until: "2027-02-20" });
    expect(qualificationEligibility({ ...span, competencies: [] }).status).toBe("guard_off");
    expect(qualificationEligibility({ ...span, skill_code: "planning", settings: on, competencies: [] }).status)
      .toBe("not_critical");
  });
  it("acceptance: expired mandatory holder is refused, an eligible alternative appears, expiry warns first", () => {
    const expired = qualificationEligibility({ ...span, settings: on, competencies: [
      { competency: "rf_rigging", level: "Trainer", assessed_date: "2024-01-01", expiry_date: "2026-12-31" }] });
    expect(expired.eligible).toBe(false);
    const alternatives = eligibleAlternatives({ end_date: span.end_date, exclude_person_id: "expired-person", candidates: [
      { person_id: "expired-person", person_name: "Expired Holder", level: "Trainer", valid_until: "2026-12-31" },
      { person_id: "other-expired", person_name: "Also Expired", level: "Advanced", valid_until: "2027-01-10" },
      { person_id: "qualified", person_name: "Qualified Alternative", level: "Advanced", valid_until: "2028-06-30" },
      { person_id: "qualified-2", person_name: "Second Alternative", level: "Practitioner", valid_until: null },
    ] });
    expect(alternatives.map((a) => a.person_id)).toEqual(["qualified", "qualified-2"]);
    const soon = qualificationEligibility({ ...span, settings: on, competencies: [
      { competency: "rf_rigging", level: "Advanced", assessed_date: "2026-01-01", expiry_date: "2027-02-15" }] });
    expect(soon.eligible).toBe(true);
    expect(expiryWarning(soon)).toBe(true);
    expect(expiryWarning(expired)).toBe(false);
  });
  it("warn-only computes the verdict but never refuses", () => {
    const v = qualificationEligibility({ ...span, competencies: [],
      settings: { ...on, qualification_warn_only: true } });
    expect(v).toMatchObject({ eligible: true, status: "missing", warn_only: true });
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual(["qualification_missing:rf_rigging"]);
    expect(preAssignmentWarning(v)).toBe(true);
  });
  it("enforces the minimum level per skill", () => {
    const settings = { ...on, qualification_min_levels: { rf_rigging: "Advanced" as const } };
    const low = qualificationEligibility({ ...span, settings, competencies: [
      { competency: "rf_rigging", level: "Practitioner", assessed_date: "2026-01-01", expiry_date: "2028-01-01" }] });
    expect(low).toMatchObject({ eligible: false, status: "below_min_level", min_level: "Advanced" });
    const ok = qualificationEligibility({ ...span, settings, competencies: [
      { competency: "rf_rigging", level: "Trainer", assessed_date: "2026-01-01", expiry_date: "2028-01-01" }] });
    expect(ok.eligible).toBe(true);
  });
  it("requires certificate/proof distinct from level, and no-expiry is not permanent there", () => {
    const settings = { ...on, qualification_proof_required_skills: ["rf_rigging"] };
    const noProof = qualificationEligibility({ ...span, settings, competencies: [
      { competency: "rf_rigging", level: "Trainer", assessed_date: "2026-01-01", expiry_date: "2028-01-01" }] });
    expect(noProof).toMatchObject({ eligible: false, status: "proof_missing", proof_required: true });
    const noExpiry = qualificationEligibility({ ...span, settings, competencies: [
      { competency: "rf_rigging", level: "Trainer", assessed_date: "2026-01-01", expiry_date: null, certificate_no: "CERT-1" }] });
    expect(noExpiry).toMatchObject({ eligible: false, status: "proof_no_expiry" });
    const ok = qualificationEligibility({ ...span, settings, competencies: [
      { competency: "rf_rigging", level: "Trainer", assessed_date: "2026-01-01", expiry_date: "2028-01-01", proof_ref: "evidence/1" }] });
    expect(ok.eligible).toBe(true);
  });
  it("an approved in-date exemption passes as exempt, an expired one does not", () => {
    const exemption = { skill_code: "rf_rigging", authority: "steering_board", reason: "Cover until renewal",
      valid_from: "2027-01-01", valid_until: "2027-03-31", approved_by: "sponsor-1" };
    const v = qualificationEligibility({ ...span, settings: on, competencies: [], exemption });
    expect(v).toMatchObject({ eligible: true, status: "exempt" });
    expect(v.warnings[0]).toContain("qualification_exempt");
    const stale = qualificationEligibility({ ...span, settings: on, competencies: [],
      exemption: { ...exemption, valid_until: "2027-01-10" } });
    expect(stale).toMatchObject({ eligible: false, status: "missing" });
  });
  it("alternatives respect minimum level and proof", () => {
    const alts = eligibleAlternatives({ end_date: span.end_date, min_level: "Advanced", proof_required: true, candidates: [
      { person_id: "low", person_name: "Low", level: "Practitioner", valid_until: "2028-01-01", certificate_no: "C1" },
      { person_id: "noproof", person_name: "No Proof", level: "Trainer", valid_until: "2028-01-01" },
      { person_id: "noexpiry", person_name: "No Expiry", level: "Trainer", valid_until: null, certificate_no: "C2" },
      { person_id: "ok", person_name: "Ok", level: "Advanced", valid_until: "2028-01-01", proof_ref: "p1" },
    ] });
    expect(alts.map((a) => a.person_id)).toEqual(["ok"]);
  });
});
