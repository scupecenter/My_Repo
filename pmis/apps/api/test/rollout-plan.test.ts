import { describe, expect, it } from "vitest";
import {
  aiDraftErrors, classifyRolloutDiff, rolloutLineErrors, summariseRolloutDiff,
} from "../src/rollout-plan/rollout-plan.rules";
import { RolloutPlanService } from "../src/rollout-plan/rollout-plan.service";

const line = (site: string, activity: string, extra: Record<string, unknown> = {}) => ({
  site_code: site, activity_code: activity, ...extra,
});

describe("ISDP-01 rollout plan / one plan (9799)", () => {
  it("accepts a clean network-planning document with sequence predecessors", () => {
    expect(rolloutLineErrors([
      line("S1", "SURVEY", { planned_start: "2027-01-01", planned_finish: "2027-01-05" }),
      line("S1", "INSTALL", { predecessor_activity_codes: ["SURVEY"] }),
      line("S2", "SURVEY"),
    ])).toEqual([]);
  });
  it("rejects duplicates, reversed dates, self parents and missing or cyclic predecessors", () => {
    const errors = rolloutLineErrors([
      line("S1", "A", { planned_start: "2027-02-01", planned_finish: "2027-01-01",
        wbs_code: "1.1", parent_wbs_code: "1.1", predecessor_activity_codes: ["B", "GHOST"] }),
      line("S1", "A"),
      line("S1", "B", { predecessor_activity_codes: ["A"] }),
    ]);
    const codes = errors.map((e) => e.code);
    expect(codes).toContain("duplicate_line");
    expect(codes).toContain("date_order");
    expect(codes).toContain("wbs_parent_self");
    expect(codes).toContain("predecessor_missing");
    expect(codes).toContain("predecessor_cycle");
  });
  it("classifies the preview Diff and never touches approved work", () => {
    expect(classifyRolloutDiff({ taskState: "approved", hasTask: true, hasWbsNode: true,
      datesDiffer: true, hasErrors: false })).toBe("skip_done");
    expect(classifyRolloutDiff({ taskState: "na", hasTask: true, hasWbsNode: false,
      datesDiffer: false, hasErrors: false })).toBe("conflict");
    expect(classifyRolloutDiff({ taskState: null, hasTask: false, hasWbsNode: false,
      datesDiffer: false, hasErrors: false })).toBe("create");
    expect(classifyRolloutDiff({ taskState: "open", hasTask: true, hasWbsNode: true,
      datesDiffer: true, hasErrors: false })).toBe("update");
    expect(classifyRolloutDiff({ taskState: "open", hasTask: true, hasWbsNode: true,
      datesDiffer: false, hasErrors: false })).toBe("unchanged");
    expect(summariseRolloutDiff(["create", "create", "skip_done", "error"]))
      .toEqual({ create: 2, update: 0, unchanged: 0, skip_done: 1, conflict: 0, error: 1 });
  });
  it("keeps AI/Ask a draft: rationale and confidence required, no decision, no apply", () => {
    expect(aiDraftErrors({ source_kind: "ai_draft",
      ai_rationale: { summary: "Shift installs after survey", confidence: 0.8 } })).toEqual([]);
    expect(aiDraftErrors({ source_kind: "file" }).length).toBeGreaterThan(0);
    expect(aiDraftErrors({ source_kind: "ai_draft",
      ai_rationale: { summary: "x", confidence: 2 } }).length).toBeGreaterThan(0);
    expect(aiDraftErrors({ source_kind: "ai_draft",
      ai_rationale: { summary: "x", confidence: 0.5 }, decision: "approved" }).length).toBeGreaterThan(0);
    expect(aiDraftErrors({ source_kind: "ai_draft",
      ai_rationale: { summary: "x", confidence: 0.5 }, apply: true }).length).toBeGreaterThan(0);
  });
  it("answers not_found while the rollout switch is off, settings still readable", async () => {
    const svc = new RolloutPlanService(
      { tx: { $queryRaw: async () => [{ j: { settings: { enabled: false }, version: 1 } }] } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined,
        regions: async () => null } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    await expect(svc.getSettings(auth)).resolves.toMatchObject({ version: 1 });
    await expect(svc.listPlans(auth)).rejects.toMatchObject({ status: 404 });
    await expect(svc.metrics(auth)).rejects.toMatchObject({ status: 404 });
    await expect(svc.preview(auth, "00000000-0000-4000-8000-000000000002"))
      .rejects.toMatchObject({ status: 404 });
  });
  it("refuses execute doors without the reassign grant", async () => {
    const svc = new RolloutPlanService(
      { tx: { $queryRaw: async () => [{ j: { settings: { enabled: true }, version: 2 } }] } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined,
        regions: async () => [] } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    await expect(svc.apply(auth, "00000000-0000-4000-8000-000000000002", {}))
      .rejects.toMatchObject({ status: 403 });
  });
});
