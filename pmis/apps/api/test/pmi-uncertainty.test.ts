import { describe, expect, it } from "vitest";
import {
  pmiUncertaintySettings, simulateUncertainty,
} from "../src/pmo-baseline/pmi-uncertainty.rules";

const on = pmiUncertaintySettings({ enabled: true, distribution: "beta_pert" });
const drivers = [
  { id: "d1", label: "Civil works", kind: "duration_days" as const, optimistic: 10, most_likely: 14, pessimistic: 24, task_ref: "task:1" },
  { id: "d2", label: "Tower erection", kind: "duration_days" as const, optimistic: 5, most_likely: 7, pessimistic: 9, task_ref: "task:2" },
];

describe("PMI uncertainty simulation (12113, topic 12)", () => {
  it("is off by default and refuses without a baseline reference", () => {
    expect(pmiUncertaintySettings(null).enabled).toBe(false);
    const off = simulateUncertainty(pmiUncertaintySettings(null),
      { baseline_ref: "baseline:v3", unit: "days", drivers });
    expect(off.problems).toContain("pmi_uncertainty_disabled");
    const noBase = simulateUncertainty(on, { baseline_ref: "", unit: "days", drivers });
    expect(noBase.problems).toContain("baseline_ref_required");
  });

  it("dry simulation never changes the baseline and is seed-deterministic", () => {
    const input = { baseline_ref: "baseline:v3", scenario_ref: "scenario:rain", unit: "days", drivers, iterations: 2000, seed: 7, target: 24 };
    const a = simulateUncertainty(on, input);
    const b = simulateUncertainty(on, input);
    expect(a.dry_run).toBe(true);
    expect(a.baseline_changed).toBe(false);
    expect(a.baseline_ref).toBe("baseline:v3");
    expect(a.percentiles).toEqual(b.percentiles);
    expect(a.pert.expected).toBeCloseTo((10 + 56 + 24) / 6 + (5 + 28 + 9) / 6, 2);
    expect(a.percentiles.p50!).toBeLessThan(a.percentiles.p90!);
    expect(a.contingency).toBeGreaterThan(0);
    expect(a.probability_within_target).toBeGreaterThan(0);
    expect(a.probability_within_target).toBeLessThan(1);
  });

  it("sensitivity ranks the widest driver first; invalid ordering is refused", () => {
    const r = simulateUncertainty(on, { baseline_ref: "baseline:v3", unit: "days", drivers, iterations: 2000, seed: 3 });
    expect(r.sensitivity[0]!.driver_id).toBe("d1");
    const bad = simulateUncertainty(on, {
      baseline_ref: "baseline:v3", unit: "days",
      drivers: [{ id: "x", label: "X", kind: "cost", optimistic: 10, most_likely: 5, pessimistic: 20 }],
    });
    expect(bad.problems).toContain("driver_order_invalid:x");
  });
});
