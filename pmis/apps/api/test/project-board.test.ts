import { describe, expect, it } from "vitest";
import {
  ALL_MEMBER_ROLES, PROJECT_BOARD_COPILOT_TEMPLATE, PROJECT_BOARD_DEFAULTS, PROJECT_BOARD_EVENTS,
  PROJECT_BOARD_SEATS, PROJECT_BOARD_ZERO_CODE_TEMPLATE, STEERING_MEMBER_ROLES,
  boardEscalation, boardEventDedupeKey, boardEventEchoSuppressed, boardParentCycle,
  boardScopeErrors, boardSeatErrors, commandCenterBadge, suggestSeatCandidates,
} from "../src/steering-committee/project-board.rules";

const board = (over: Record<string, unknown> = {}) => ({
  id: "b1", scope_kind: "project" as const, project_id: "p1", parent_committee_id: "s1", enabled: true, ...over,
});

describe("optional Project Board over steering_committees (99950)", () => {
  it("1. off by default: no badge, no escalation, defaults declared", () => {
    expect(PROJECT_BOARD_DEFAULTS).toEqual({
      enabled: false, default_escalation_policy: "parent_steering", required_for_high_value: false,
    });
    expect(commandCenterBadge(PROJECT_BOARD_DEFAULTS, 7)).toBe(0);
    expect(boardEscalation({
      settings: PROJECT_BOARD_DEFAULTS, withinAuthorityTolerance: false,
      ackOverdue: true, undecidedOrQuorumFailed: true, hasParentSteering: true,
    })).toEqual({ escalate: false, target: null, reasons: ["project_board_disabled"] });
  });

  it("2. scope kinds global/portfolio/project/party with consistency and no cycles", () => {
    expect(boardScopeErrors(board())).toEqual([]);
    expect(boardScopeErrors(board({ project_id: null, project_code: null }))).toContain("project_board_needs_project");
    expect(boardScopeErrors({ id: "x", scope_kind: "portfolio", enabled: true })).toContain("portfolio_committee_needs_portfolio");
    expect(boardScopeErrors({ id: "x", scope_kind: "party", enabled: true })).toContain("party_committee_needs_party");
    expect(boardScopeErrors({ id: "x", scope_kind: "global", enabled: true })).toEqual([]);
    // A legacy committee carries the default scope_kind "project" with no
    // project and no parent: it is not a board and stays valid as before.
    expect(boardScopeErrors({ id: "x", scope_kind: "project", enabled: true })).toEqual([]);
    const chain = [board(), { id: "s1", scope_kind: "global" as const, parent_committee_id: "b1", enabled: true }];
    expect(boardParentCycle(chain, "b1", "s1")).toBe(true);
    expect(boardParentCycle(chain, "s1", null)).toBe(false);
  });

  it("3. three standard seats beside the seven original roles; executive required before enabling", () => {
    expect(STEERING_MEMBER_ROLES).toHaveLength(7);
    expect(PROJECT_BOARD_SEATS).toEqual(["executive", "senior_user", "senior_supplier"]);
    expect(ALL_MEMBER_ROLES).toHaveLength(10);
    const seats = [
      { user_id: "u1", role: "executive" }, { user_id: "u2", role: "senior_user" },
      { user_id: "u3", role: "senior_supplier" }, { user_id: "u4", role: "pmo_secretary" },
    ];
    expect(boardSeatErrors("project", true, seats)).toEqual([]);
    expect(boardSeatErrors("project", true, seats.slice(1))).toContain("project_board_needs_executive");
    expect(boardSeatErrors("project", false, [])).toEqual([]);
    expect(boardSeatErrors("global", true, [{ user_id: "u1", role: "chair" }])).toEqual([]);
    // The same legacy committee needs no executive seat until it is a board.
    expect(boardSeatErrors("project", true, [{ user_id: "u1", role: "chair" }], false)).toEqual([]);
    // Members are chosen by user_id only; project-role suggestion is a filter.
    const candidates = [
      { user_id: "u1", project_role: "sponsor" }, { user_id: "u2", project_role: "vendor lead" },
      { user_id: "u3", project_role: "operations manager" },
    ];
    expect(suggestSeatCandidates(candidates, "executive").map((c) => c.user_id)).toEqual(["u1"]);
    expect(suggestSeatCandidates(candidates, "senior_supplier").map((c) => c.user_id)).toEqual(["u2"]);
  });

  it("4. four escalation rules route to the parent steering committee", () => {
    const on = { ...PROJECT_BOARD_DEFAULTS, enabled: true, required_for_high_value: true };
    const base = { settings: on, withinAuthorityTolerance: true, ackOverdue: false, undecidedOrQuorumFailed: false, hasParentSteering: true };
    expect(boardEscalation(base).escalate).toBe(false);
    expect(boardEscalation({ ...base, withinAuthorityTolerance: false }).reasons)
      .toEqual(["over_authority_tolerance", "high_value_board_required"]);
    expect(boardEscalation({ ...base, ackOverdue: true }).target).toBe("parent_steering");
    expect(boardEscalation({ ...base, undecidedOrQuorumFailed: true }).escalate).toBe(true);
    expect(boardEscalation({ ...base, settings: { ...on, default_escalation_policy: "manual" as const }, ackOverdue: true }).escalate).toBe(false);
  });

  it("5. six Outbox events with echo guard and dedupe keys", () => {
    expect(PROJECT_BOARD_EVENTS).toHaveLength(6);
    expect(boardEventEchoSuppressed({ echo_source: "project_board" })).toBe(true);
    expect(boardEventEchoSuppressed({})).toBe(false);
    expect(boardEventDedupeKey("b1", "project_board_created", "abc")).toBe("project_board:b1:project_board_created:abc");
  });

  it("6. Zero-Code template and Assistant template are optional and proposal-only", () => {
    expect(PROJECT_BOARD_ZERO_CODE_TEMPLATE.optional).toBe(true);
    expect(PROJECT_BOARD_ZERO_CODE_TEMPLATE.seats).toEqual(["executive", "senior_user", "senior_supplier", "pmo_secretary"]);
    expect(PROJECT_BOARD_COPILOT_TEMPLATE.proposal_only).toBe(true);
    expect(PROJECT_BOARD_COPILOT_TEMPLATE.prompt_en).toContain("forbidden");
    expect(commandCenterBadge({ ...PROJECT_BOARD_DEFAULTS, enabled: true }, 3)).toBe(3);
  });
});
