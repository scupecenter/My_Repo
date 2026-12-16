import { describe, expect, it } from "vitest";
import { exceptionSla, forecastExposure, portfolioHealth, resolveTowerConfig, towerSummary } from "../src/pmo-predictive/pmo-predictive.rules";
import { PmoPredictiveService } from "../src/pmo-predictive/pmo-predictive.service";
describe("predictive warning, health and control tower (11721)", () => {
  it("forecasts exposure and warns on a rising slope, never from one reading", () => {
    const f = forecastExposure([{ week: "w1", exposure: 100 }, { week: "w2", exposure: 120 }, { week: "w3", exposure: 140 }], 2);
    expect(f.available).toBe(true); expect(f.forecast[0]!.exposure).toBeGreaterThan(140); expect(f.warning).toBe("critical");
    expect(forecastExposure([{ week: "w1", exposure: 10 }], 4).available).toBe(false);
  });
  it("explains every health component behind the index", () => {
    const h = portfolioHealth({ spi: 0.9, critical_risks: 1, total_risks: 10, overdue_responses: 1, open_responses: 4,
      open_exceptions: 2, sla_breaches: 1, freshness_days: 2 });
    expect(h.index).toBeGreaterThan(60); expect(h.components).toHaveLength(5);
    expect(h.components.every((c) => c.basis.length > 0)).toBe(true);
  });
  it("breaches acknowledgement SLA and escalates an unowned exception", () => {
    const e = { id: "1", owner: null, status: "open" as const, severity: "high" as const,
      created_at: "2026-12-01T00:00:00Z", acknowledged_at: null, escalation_level: 0, sla_due_at: null };
    const sla = exceptionSla(e, "2026-12-03T00:00:00Z");
    expect(sla.ack_breached).toBe(true); expect(sla.should_escalate).toBe(true);
    expect(towerSummary([e], "2026-12-03T00:00:00Z").unowned).toBe(1);
  });
  it("scores nothing without a live reading in scope", () => {
    const h = portfolioHealth({ spi: null, critical_risks: null, total_risks: null, overdue_responses: null,
      open_responses: null, open_exceptions: null, sla_breaches: null, freshness_days: null });
    expect(h.index).toBeNull(); expect(h.band).toBe("unknown");
    expect(h.components.every((c) => c.score === null)).toBe(true);
  });
  it("derives health from live scoped readings and scopes the tower by regions", async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const today = new Date().toISOString().slice(0, 10);
    const svc = new PmoPredictiveService(
      { tx: { $queryRaw: async (sql: { strings: string[]; values: unknown[] }) => {
          const text = sql.strings.join("?"); calls.push({ text, values: sql.values });
          if (text.includes("pmo_predictive_settings_json")) return [{ j: { settings: { enabled: true, forecast_weeks: 4,
            warn_slope_pct: 5, critical_slope_pct: 15,
            health_weights: { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 } }, version: 1 } }];
          if (text.includes("pmo_risk_exposure_trend")) return [{ j: { items: [
            { week_start: "w1", exposure: 100, snapshot_date: today }, { week_start: "w2", exposure: null, snapshot_date: null },
            { week_start: "w3", exposure: 120, snapshot_date: today }] } }];
          if (text.includes("pmo_risk_aggregation")) return [{ j: { portfolio: { open_total: 10, by_band: { critical: 1 } },
            responses: { open_total: 4, overdue_total: 1 } } }];
          if (text.includes("pmo_control_tower_json")) return [{ j: [] }];
          throw new Error(text);
        } } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined,
        isAdmin: async () => false, regions: async () => [7] } as never);
    const r = await svc.predictive({ user: { id: "x" } } as never);
    expect(r.points).toHaveLength(2);
    expect(r.health.index).not.toBeNull();
    const spi = r.health.components.find((c) => c.key === "spi")!;
    expect(spi.score).toBeNull(); expect(spi.available).toBe(false);
    expect(spi.basis).toContain("SPI not computed");
    expect(spi.basis).toContain("EV/PV");
    expect(r.health.excluded_components).toContain("spi");
    expect(r.health.components.find((c) => c.key === "risk_exposure")!.basis).toBe("1 critical of 10 open risks");
    expect(r.health.components.find((c) => c.key === "freshness")!.basis).toContain("0 days old");
    const towerCall = calls.find((c) => c.text.includes("pmo_control_tower_json"))!;
    expect(towerCall.values).toEqual([[7]]);
    const aggCall = calls.find((c) => c.text.includes("pmo_risk_aggregation"))!;
    expect(aggCall.values).toContainEqual([7]);
  });
  it("gives a caller with no risks regions an empty tower scope and no health index", async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const svc = new PmoPredictiveService(
      { tx: { $queryRaw: async (sql: { strings: string[]; values: unknown[] }) => {
          const text = sql.strings.join("?"); calls.push({ text, values: sql.values });
          if (text.includes("pmo_predictive_settings_json")) return [{ j: { settings: { enabled: true, forecast_weeks: 4,
            health_weights: { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 } }, version: 1 } }];
          if (text.includes("pmo_control_tower_json")) return [{ j: [] }];
          if (text.includes("app_actor_region_filter")) return [{ j: false }];
          throw new Error(text);
        } } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined,
        isAdmin: async () => false, regions: async () => [] } as never);
    const r = await svc.predictive({ user: { id: "x" } } as never);
    expect(r.health.index).toBeNull(); expect(r.forecast.available).toBe(false);
    expect(calls.find((c) => c.text.includes("pmo_control_tower_json"))!.values).toEqual([[]]);
    expect(calls.some((c) => c.text.includes("pmo_risk_aggregation"))).toBe(false);
  });
  it("counts exceptions for a global settings admin only, never a region delegate", async () => {
    const run = async (globalAdmin: boolean) => {
      const calls: Array<{ text: string; values: unknown[] }> = [];
      const svc = new PmoPredictiveService(
        { tx: { $queryRaw: async (sql: { strings: string[]; values: unknown[] }) => {
            const text = sql.strings.join("?"); calls.push({ text, values: sql.values });
            if (text.includes("pmo_predictive_settings_json")) return [{ j: { settings: { enabled: true, forecast_weeks: 4,
              health_weights: { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 } }, version: 1 } }];
            if (text.includes("pmo_control_tower_json")) return [{ j: [{ id: "1", owner: "o", status: "open",
              severity: "high", created_at: new Date().toISOString(), acknowledged_at: null,
              escalation_level: 0, sla_due_at: null }] }];
            if (text.includes("app_actor_region_filter")) return [{ j: globalAdmin }];
            throw new Error(text);
          } } } as never,
        { requireModuleView: async () => undefined, requireAdmin: async () => undefined,
          isAdmin: async () => true, regions: async () => [] } as never);
      const r = await svc.predictive({ user: { id: "x" } } as never);
      const gate = calls.find((c) => c.text.includes("app_actor_region_filter"))!;
      expect(gate.text).toContain("IS NULL");
      return r.health.components.find((c) => c.key === "exceptions")!;
    };
    expect((await run(true)).score).not.toBeNull();
    expect((await run(false)).score).toBeNull();
  });
  it("judges ack and escalation by the stored settings, not the defaults", () => {
    const e = { id: "1", owner: "o", status: "acknowledged" as const, severity: "high" as const,
      created_at: "2026-12-01T00:00:00Z", acknowledged_at: "2026-12-01T01:00:00Z",
      escalation_level: 1, sla_due_at: null };
    // Stored: ack 2h, one escalation level per 10h, cap 2, sms only.
    const stored = { ack_sla_hours: 2, escalation_sla_hours: 10, max_escalation_level: 2,
      notify_channels: ["sms" as const] };
    const sla = exceptionSla(e, "2026-12-02T00:00:00Z", stored);
    expect(sla.ack_due_at).toBe("2026-12-01T02:00:00.000Z");
    expect(sla.escalation_due_at).toBe("2026-12-01T20:00:00.000Z"); // level 2 due at +20h
    expect(sla.escalation_breached).toBe(true); expect(sla.should_escalate).toBe(true);
    expect(sla.next_escalation_level).toBe(2);
    expect(sla.escalation_notify_channels).toEqual(["sms"]);
    // At the stored cap nothing escalates further, however old it gets.
    const capped = exceptionSla({ ...e, escalation_level: 2 }, "2027-01-01T00:00:00Z", stored);
    expect(capped.should_escalate).toBe(false); expect(capped.escalation_due_at).toBeNull();
    expect(capped.escalation_notify_channels).toEqual([]);
    // A stored cap of 0 disables escalation entirely; partial stored
    // settings complete field by field instead of reverting wholesale.
    expect(exceptionSla({ ...e, status: "open" as const, escalation_level: 0 },
      "2027-01-01T00:00:00Z", { max_escalation_level: 0 }).should_escalate).toBe(false);
    expect(resolveTowerConfig({ ack_sla_hours: 2 })).toMatchObject(
      { ack_sla_hours: 2, escalation_sla_hours: 72, max_escalation_level: 3 });
    const summary = towerSummary([e], "2026-12-02T00:00:00Z", stored);
    expect(summary.sla_breaches).toBe(1); expect(summary.escalation_due).toBe(1);
  });
  it("tower() applies the stored control_tower settings end to end", async () => {
    const svc = new PmoPredictiveService(
      { tx: { $queryRaw: async (sql: { strings: string[] }) => {
          const text = sql.strings.join("?");
          if (text.includes("pmo_predictive_settings_json")) return [{ j: { settings: { enabled: true,
            forecast_weeks: 4, health_weights: { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 },
            control_tower: { ack_sla_hours: 1, escalation_sla_hours: 2, max_escalation_level: 1,
              notify_channels: ["whatsapp"] } }, version: 1 } }];
          if (text.includes("pmo_control_tower_json")) return [{ j: [{ id: "1", owner: "o", status: "open",
            severity: "high", created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
            acknowledged_at: null, escalation_level: 0, sla_due_at: null }] }];
          throw new Error(text);
        } } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined,
        regions: async () => null } as never);
    const r = await svc.tower({ user: { id: "x" } } as never);
    expect(r.items[0]!.sla.ack_breached).toBe(true);
    expect(r.items[0]!.sla.escalation_breached).toBe(true);
    expect(r.items[0]!.sla.should_escalate).toBe(true);
    expect(r.items[0]!.sla.escalation_notify_channels).toEqual(["whatsapp"]);
    expect(r.escalation_due).toBe(1);
  });
  it("reading settings needs admin.settings view, never dashboard alone", async () => {
    const seen: string[] = [];
    const svc = new PmoPredictiveService(
      { tx: { $queryRaw: async () => [{ j: { settings: { enabled: false }, version: 0 } }] } } as never,
      { requireModuleView: async (_a: unknown, module: string) => { seen.push(module); },
        requireAdmin: async () => undefined, regions: async () => null } as never);
    await svc.getSettings({ user: { id: "x" } } as never);
    expect(seen).toEqual(["admin.settings"]);
  });
  it("a manual escalation at the stored maximum is refused before the SQL door", async () => {
    const calls: string[] = [];
    const svc = new PmoPredictiveService(
      { tx: { $queryRaw: async (sql: { strings: string[] }) => {
          const text = sql.strings.join("?"); calls.push(text);
          if (text.includes("pmo_predictive_settings_json")) return [{ j: { settings: { enabled: true,
            forecast_weeks: 4, health_weights: { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 },
            control_tower: { ack_sla_hours: 24, escalation_sla_hours: 72, max_escalation_level: 2,
              notify_channels: ["in_app"] } }, version: 1 } }];
          if (text.includes("pmo_control_tower_json")) return [{ j: [{ id: "11111111-1111-4111-8111-111111111111",
            owner: "o", status: "escalated", severity: "high", created_at: "2026-12-01T00:00:00Z",
            acknowledged_at: null, escalation_level: 2, sla_due_at: null }] }];
          throw new Error(text);
        } } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined,
        regions: async () => null } as never);
    await expect(svc.actException({ user: { id: "x" } } as never,
      "11111111-1111-4111-8111-111111111111", "escalate", { reason: "escalate now" }))
      .rejects.toMatchObject({ status: 409 });
    expect(calls.some((c) => c.includes("pmo_control_tower_act"))).toBe(false);
  });
  it("stays off by default", async () => {
    const svc = new PmoPredictiveService(
      { tx: { $queryRaw: async () => [{ j: { settings: { enabled: false }, version: 0 } }] } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined, regions: async () => null } as never);
    await expect(svc.tower({ user: { id: "x" } } as never)).rejects.toMatchObject({ status: 404 });
  });
});
