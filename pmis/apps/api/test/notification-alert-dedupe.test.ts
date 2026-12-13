import { describe, expect, it } from "vitest";
import { ALERT_DEDUPE_DEFAULTS, dedupeAlerts, type DedupeAlert } from "../src/notifications/alert-dedupe";

/**
 * 9659 deterministic baseline: the same representative sample before (grouping off, the default)
 * and after (grouping on). Sample of 20 alerts to one recipient inside one 60-minute window:
 * site 1 down x8, site 2 degraded x5, site 3 down x3, urgent x2, required escalation x2.
 * Before: 20 delivered, 13 repeats, duplicate 65%, actionable 35%, lost escalation 0.
 * After: 7 delivered, 13 grouped, duplicate 0%, actionable 100%, lost escalation 0.
 */
const sample = (): DedupeAlert[] => {
  const out: DedupeAlert[] = [];
  let at = 0;
  const push = (n: number, a: Partial<DedupeAlert>) => {
    for (let i = 0; i < n; i++) out.push({ recipient: "u1", kind: "alert_rule", title: "", link: null, at_minutes: at++, ...a });
  };
  push(8, { title: "Site 1 down", link: "/sites/1", entity: "site1", state: "down" });
  push(5, { title: "Site 2 degraded", link: "/sites/2", entity: "site2", state: "degraded" });
  push(3, { title: "Site 3 down", link: "/sites/3", entity: "site3", state: "down" });
  push(2, { title: "Site 1 down", link: "/sites/1", entity: "site1", state: "down", severity: "urgent" });
  push(2, { kind: "escalation_notice", title: "Escalated: Site 1 down", link: "/sites/1", escalation: true });
  return out;
};

describe("alert dedupe/grouping (9659)", () => {
  it("is off by default and measures the baseline on the representative sample", () => {
    expect(ALERT_DEDUPE_DEFAULTS).toMatchObject({ enabled: false, window_minutes: 60, urgent_bypass: true });
    const before = dedupeAlerts(sample(), ALERT_DEDUPE_DEFAULTS);
    expect(before.metrics).toEqual({
      total: 20, delivered: 20, grouped: 0, repeats: 13,
      duplicate_pct: 65, actionable_pct: 35,
      escalation_total: 2, escalation_delivered: 2, lost_escalation: 0,
    });
  });

  it("groups repeats after enabling, on the same sample, losing no urgent or escalation alert", () => {
    const after = dedupeAlerts(sample(), { ...ALERT_DEDUPE_DEFAULTS, enabled: true });
    expect(after.metrics).toEqual({
      total: 20, delivered: 7, grouped: 13, repeats: 13,
      duplicate_pct: 0, actionable_pct: 100,
      escalation_total: 2, escalation_delivered: 2, lost_escalation: 0,
    });
    expect(after.delivered.filter((a) => a.severity === "urgent")).toHaveLength(2);
    expect(after.delivered.filter((a) => a.kind === "escalation_notice")).toHaveLength(2);
  });

  it("never groups urgent or escalation even if urgent_bypass is stored false", () => {
    const r = dedupeAlerts(sample(), { ...ALERT_DEDUPE_DEFAULTS, enabled: true, urgent_bypass: false });
    expect(r.metrics.lost_escalation).toBe(0);
    expect(r.delivered).toHaveLength(7);
  });

  it("delivers again after the window and on a state change; grouping keys are configurable", () => {
    const base = { recipient: "u1", kind: "alert_rule", title: "Site 1 down", link: "/sites/1" };
    const timed = dedupeAlerts(
      [{ ...base, at_minutes: 0 }, { ...base, at_minutes: 30 }, { ...base, at_minutes: 61 }, { ...base, title: "Site 1 up", at_minutes: 62 }],
      { ...ALERT_DEDUPE_DEFAULTS, enabled: true },
    );
    expect([timed.metrics.delivered, timed.metrics.grouped]).toEqual([3, 1]);
    const byEntityState = dedupeAlerts(
      [
        { recipient: "u1", kind: "alert_rule", title: "down (check 1)", entity: "site1", state: "down", at_minutes: 0 },
        { recipient: "u1", kind: "alert_rule", title: "down (check 2)", entity: "site1", state: "down", at_minutes: 1 },
        { recipient: "u2", kind: "alert_rule", title: "down (check 2)", entity: "site1", state: "down", at_minutes: 1 },
      ],
      { ...ALERT_DEDUPE_DEFAULTS, enabled: true, grouping_keys: ["kind", "entity", "state"] },
    );
    expect([byEntityState.metrics.delivered, byEntityState.metrics.grouped]).toEqual([2, 1]);
  });
});
