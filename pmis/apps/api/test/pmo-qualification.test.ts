import { describe, expect, it } from "vitest";
import { qualificationEligibility } from "../src/pmo-allocation/qualification.rules";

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
});
