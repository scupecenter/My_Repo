/** INIT-07 governance links for INIT-03 (carrier #3915). Pure. */
import { describe, expect, it } from "vitest";
import {
  assessInit07ChangeLinks,
  assertInit07RoleAssignments,
  init07LinkSettingsFromStored,
  type Init07ChangeLinksInput,
  type Init07RoleAssignment,
} from "../src/pmo-features/init07-governance-links.rules";

const projectId = "proj-1";
const assignments: Init07RoleAssignment[] = [
  { userId: "admin", role: "users_admin", projectId },
  { userId: "exec", role: "executive", projectId, isPrimary: true, deputyUserId: "dep" },
  { userId: "exec", role: "sponsor", projectId, isPrimary: true },
  { userId: "sponsor2", role: "sponsor", projectId },
  { userId: "su", role: "senior_user", projectId },
  { userId: "ss", role: "senior_supplier", projectId },
  { userId: "pmo", role: "pmo", projectId },
  { userId: "pm", role: "project_manager", projectId, isPrimary: true },
  { userId: "eng", role: "engineer", projectId, workPackageId: "wp-1" },
  { userId: "qa", role: "quality", projectId },
  { userId: "fin", role: "finance", projectId },
  { userId: "acc", role: "acceptance", projectId },
  { userId: "ops", role: "operations", projectId },
  { userId: "chair", role: "committee_chair", projectId, isPrimary: true },
  { userId: "member", role: "committee_member", projectId },
  { userId: "con", role: "contractor", projectId, workPackageId: "wp-1" },
];
const settings = init07LinkSettingsFromStored({ enabled: true });
const base: Init07ChangeLinksInput = {
  projectId, changeRequestId: "cr-1", requestedBy: "eng",
  affected: [
    { kind: "task", id: "t1", ownerId: "eng" },
    { kind: "milestone", id: "m1", ownerId: "pm" },
    { kind: "sequence", id: "s1", ownerId: "pm" },
  ],
  stakeholderUserIds: ["su"],
  assignments,
  scheduleShiftDays: 2, costShiftPct: 1,
  touchesFrozenBaseline: false, affectsAcceptance: false,
  affectsQuality: false, affectsBenefits: false,
};

describe("init07 roles (318-320)", () => {
  it("accepts the full model; one Executive = primary Sponsor", () => {
    expect(assertInit07RoleAssignments(projectId, assignments)).toHaveLength(assignments.length);
  });
  it("refuses second Executive and Sponsor/PM clash", () => {
    expect(() => assertInit07RoleAssignments(projectId, [
      ...assignments, { userId: "e2", role: "executive", projectId, isPrimary: true },
    ])).toThrow(/one Board Executive/);
    expect(() => assertInit07RoleAssignments(projectId, [
      { userId: "x", role: "sponsor", projectId, isPrimary: true },
      { userId: "x", role: "project_manager", projectId, isPrimary: true },
    ])).toThrow(/delegates/);
  });
});

describe("init07 change links", () => {
  it("inside Stage Tolerances the PM decides; stakeholders notified once", () => {
    const out = assessInit07ChangeLinks(settings, base);
    expect(out.governance.decision_body).toBe("project_manager");
    expect(out.governance.decider_user_ids).toEqual(["pm"]);
    const ids = out.stakeholder_links.map((l) => l.user_id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("pmo");
    expect(ids).not.toContain("eng");
    expect(out.writes).toBe(false);
    expect(out.ai_can_approve).toBe(false);
  });
  it("baseline + acceptance impact escalates to Board with domain links", () => {
    const out = assessInit07ChangeLinks(settings, {
      ...base, scheduleShiftDays: 20, costShiftPct: 12,
      touchesFrozenBaseline: true, affectsAcceptance: true,
      affectsQuality: true, affectsBenefits: true, proposedByAi: true,
    });
    expect(out.governance.decision_body).toBe("board");
    expect(out.governance.decider_user_ids).toContain("exec");
    const ids = out.stakeholder_links.map((l) => l.user_id);
    for (const u of ["su", "ss", "qa", "fin", "acc", "ops"]) expect(ids).toContain(u);
    expect(out.governance.pmo_controlling.overrides_board).toBe(false);
    expect(out.governance.pmo_controlling.overrides_independent_acceptance).toBe(false);
    expect(out.automation.new_baseline_only_on_approved_change).toBe(true);
    expect(out.automation.previous_baseline_retained).toBe(true);
  });
  it("above Board tolerance the committee decides; requester never decides", () => {
    const out = assessInit07ChangeLinks(settings, { ...base, scheduleShiftDays: 90 });
    expect(out.governance.decision_body).toBe("committee");
    expect(() => assessInit07ChangeLinks(settings, { ...base, requestedBy: "pm" }))
      .toThrow(/never decides their own/);
  });
  it("off settings refuse closed; locked links cannot be stored off", () => {
    expect(() => assessInit07ChangeLinks(
      init07LinkSettingsFromStored({}), base,
    )).toThrow(/refused closed/);
    expect(init07LinkSettingsFromStored({ require_stakeholder_links: false })
      .require_stakeholder_links).toBe(true);
  });
});
