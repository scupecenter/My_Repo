import { describe, expect, it } from "vitest";
import {
  WORKFORCE_SETTINGS,
  compareScenarios,
  contractorCapBreaches,
  hiringNeedFte,
  successionThinSpots,
  workforceGaps,
} from "../src/pmo-allocation/workforce-planning.rules";

describe("workforce planning (11621)", () => {
  it("is off by default with bilingual labels", () => {
    expect(WORKFORCE_SETTINGS.enabled).toBe(false);
    expect(WORKFORCE_SETTINGS.labels.ar).toBeTruthy();
  });
  it("names short, overloaded and surplus skill-periods with the gap", () => {
    const gaps = workforceGaps([
      { skill: "rf", period: "2027-01", demand_fte: 10, supply_fte: 6, contractor_fte: 2 },
      { skill: "cw", period: "2027-01", demand_fte: 5, supply_fte: 8, contractor_fte: 0 },
      { skill: "te", period: "2027-01", demand_fte: 8, supply_fte: 8, contractor_fte: 0 },
    ]);
    expect(gaps[0]).toMatchObject({ gap_fte: 2, utilisation_pct: 125, status: "overloaded", contractor_share_pct: 25 });
    expect(gaps[1]!.status).toBe("surplus");
    expect(gaps[2]!.status).toBe("balanced");
    expect(contractorCapBreaches(workforceGaps([{ skill: "rf", period: "2027-02", demand_fte: 4, supply_fte: 1, contractor_fte: 3 }]))).toEqual(["rf:2027-02"]);
  });
  it("sizes the hiring need at target utilisation and compares scenarios", () => {
    expect(hiringNeedFte(85, 80, 85)).toBe(20);
    expect(hiringNeedFte(50, 100, 85)).toBe(0);
    const cmp = compareScenarios([
      { name: "base", rows: [{ skill: "rf", period: "2027-01", demand_fte: 10, supply_fte: 6, contractor_fte: 2 }] },
      { name: "hire", rows: [{ skill: "rf", period: "2027-01", demand_fte: 10, supply_fte: 10, contractor_fte: 0 }] },
    ]);
    expect(cmp[0]).toMatchObject({ shortfall_fte: 2, overloaded_periods: 1 });
    expect(cmp[1]).toMatchObject({ shortfall_fte: 0, overloaded_periods: 0, contractor_share_pct: 0 });
  });
  it("names succession coverage, thin benches and the hiring need per row", () => {
    const gaps = workforceGaps([
      { skill: "rf", period: "2027-01", demand_fte: 10, supply_fte: 8, contractor_fte: 0, succession_ready_fte: 1 },
      { skill: "cw", period: "2027-01", demand_fte: 5, supply_fte: 8, contractor_fte: 0, succession_ready_fte: 4 },
    ]);
    expect(gaps[0]).toMatchObject({ succession_coverage_pct: 12.5, hiring_need_fte: 3.76 });
    expect(gaps[1]).toMatchObject({ succession_coverage_pct: 50, hiring_need_fte: 0 });
    expect(successionThinSpots(gaps)).toEqual(["rf:2027-01"]);
  });
});
