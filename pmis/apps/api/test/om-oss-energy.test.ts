import { describe, expect, it } from "vitest";
import {
  OM_OSS_ENERGY_CAN_EXECUTE, omDecommissionRefreshSchema, omDecommissionRefreshVerdict,
  omDegradationVerdict, omEnergyAnomaly, omOssAlarmSchema,
  omSpecificConsumption, omTelemetryReadingSchema,
} from "../src/om/om-oss-energy.schema";

/** Items 44/48 acceptance (pure layer; DB door tests run in CI exact-head). */
describe("om oss/energy items 44/48", () => {
  it("can_execute is hard false", () => {
    expect(OM_OSS_ENERGY_CAN_EXECUTE).toBe(false);
  });

  it("alarm body: unmapped allowed, unknown keys refused", () => {
    const ok = omOssAlarmSchema.parse({
      region_id: 1, source_ref: "oss-1", alarm_code: "power_fail",
      started_at: "2026-12-26T10:00:00Z",
    });
    expect(ok.source_system).toBe("oss");
    expect(() => omOssAlarmSchema.parse({
      region_id: 1, source_ref: "oss-1", started_at: "2026-12-26T10:00:00Z", tenant_id: "x",
    })).toThrow();
  });

  it("reading body: source_type is closed, fuel needs its fields", () => {
    const r = omTelemetryReadingSchema.parse({
      region_id: 1, site_id: "00000000-0000-4000-8000-000000000001",
      dedupe_key: "fuel:site1:2026-12-26", metric_code: "fuel_dispensed_litres",
      value: 120.5, unit: "L", source_type: "manual",
      recorded_at: "2026-12-26T10:00:00Z",
    });
    expect(r.metric_code).toBe("fuel_dispensed_litres");
    expect(() => omTelemetryReadingSchema.parse({ ...r, source_type: "guess" })).toThrow();
  });

  it("anomaly thresholds explain, never execute", () => {
    expect(omEnergyAnomaly("battery_pct", 10, {})).toBe("battery_low");
    expect(omEnergyAnomaly("fuel_level_pct", 5, {})).toBe("fuel_low");
    expect(omEnergyAnomaly("battery_pct", 90, {})).toBeNull();
    expect(omEnergyAnomaly("energy_kwh", 0, {})).toBeNull();
  });

  it("18: degradation is explainable recent-vs-baseline, proposal only", () => {
    expect(omDegradationVerdict(100, 70, 20)).toEqual({ degraded: true, changePct: -30 });
    expect(omDegradationVerdict(100, 95, 20).degraded).toBe(false);
    expect(omDegradationVerdict(10, 13, 20, "rise").degraded).toBe(true);
    expect(omDegradationVerdict(0, 5, 20)).toEqual({ degraded: false, changePct: null });
    expect(omDegradationVerdict(null, 5, 20).degraded).toBe(false);
  });

  it("15/16: decommission/refresh needs asset or site and a documented reason, never executes", () => {
    const ok = omDecommissionRefreshSchema.parse({
      region_id: 1, asset_id: "00000000-0000-4000-8000-000000000001",
      kind: "refresh", reason: "end of support life reached",
    });
    expect(ok.kind).toBe("refresh");
    expect(() => omDecommissionRefreshSchema.parse({
      region_id: 1, kind: "decommission", reason: "end of support life reached",
    })).toThrow();
    expect(omDecommissionRefreshVerdict(2)).toEqual({ allowed: false, openTickets: 2, canExecute: false });
    expect(omDecommissionRefreshVerdict(0).allowed).toBe(true);
  });

  it("specific consumption needs a positive denominator", () => {
    expect(omSpecificConsumption(300, 1000)).toBeCloseTo(0.3);
    expect(omSpecificConsumption(300, 0)).toBeNull();
    expect(omSpecificConsumption(null, 1000)).toBeNull();
  });
});
