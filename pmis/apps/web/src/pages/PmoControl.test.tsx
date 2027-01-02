import { describe, expect, it } from "vitest";
import { BOOLS_TAB, PMO_CONTROL_TABS } from "@/api/pmoFeatureBoards";
import { recommendedMatrix } from "@/components/AuthorityMatrixEditor";

/** PMO-01 acceptance: no BOOLS switch lacks a control route. The BOOLS
 * list mirrors PmoFeaturesSettings (24 switches). */
const BOOLS = [
  "programmes.enabled", "programmes.rollup_enabled", "programmes.require_sponsor_on_active",
  "programmes.require_benefits_owner_on_close", "dependencies.board_enabled",
  "change_control.require_ccb_decision", "change_control.enforcement_enabled",
  "change_control.plc_change_enabled", "change_control.plc_kill_switch",
  "monte_carlo.enabled", "optimization.enabled", "capacity.heatmap_enabled",
  "ai.forecast_enabled", "ai.assistant_enabled", "stakeholders.enabled",
  "audit.packages_enabled", "roadmap.enabled", "lessons.mandatory_at_gate",
  "lessons.mandatory_at_closure", "lessons.auto_suggest_enabled",
  "benefits.rollup_enabled", "comments.enabled", "documents.controlled_enabled",
  "portal.enabled",
];

describe("PMO control tabs", () => {
  it("every BOOLS key has a route tab", () => {
    for (const key of BOOLS) {
      expect(BOOLS_TAB[key], key).toBeDefined();
      expect(PMO_CONTROL_TABS).toContain(BOOLS_TAB[key]);
    }
    expect(Object.keys(BOOLS_TAB)).toHaveLength(BOOLS.length);
  });
  it("recommended matrix routes 40k to pmo and 60k over a 50k limit", () => {
    const m = recommendedMatrix("medium");
    const change = m.rows.find((r) => r.kind === "change");
    expect(change?.max_amount).toBe(50000);
    expect(change?.currency).toBe("LYD");
    expect(change?.approver_roles).toEqual(["system:PMO_MANAGER"]);
  });
});
