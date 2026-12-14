import { describe, expect, it } from "vitest";
import { eligibleAlternatives, expiryWarning, qualificationEligibility } from "../src/pmo-allocation/qualification.rules";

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
});
