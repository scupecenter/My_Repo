import { describe, expect, it } from "vitest";
import {
  INITIATION_COMMUNICATIONS_PERMISSIONS, assessInitiationCommunicationsPlan,
  assertInitiationCommunicationsDraftApproved, buildInitiationCommunicationsAiDraft,
  effectiveInitiationCommunicationsSettings, planInitiationDispatch, transitionInitiationCommunicationsAiDraft,
  validateInitiationCommunicationsSettings, type InitiationCommunicationsPlan,
} from "../src/notifications/initiation-communications.rules";

const pmi = { enabled: true, channels: ["in_app", "email"] };
const plan: InitiationCommunicationsPlan = {
  project_ref: "P1", initiation_card_ref: "INIT-1", plc_stage_ref: "initiation", plc_gate_ref: "gate-0",
  plan_owner_id: "pm", channels: ["in_app", "email"],
  events: ["initiation_submitted", "initiation_approved", "stage_gate_decision", "exception"],
  stakeholders: [
    { id: "sponsor", group: "sponsor", influence: 5, interest: 5, channels: ["email"], owner_id: "pm" },
    { id: "regulator", group: "regulator", influence: 5, interest: 1, channels: ["in_app"], owner_id: "pm" },
  ],
};

describe("initiation Communications/Stakeholder plan", () => {
  it("is ready with owned stakeholders and settings-enabled channels; projects to PMO/Dashboard", () => {
    const v = assessInitiationCommunicationsPlan(plan, undefined, pmi);
    expect(v.ready).toBe(true);
    expect(v.dashboard_row).toMatchObject({ surface: "pmo_dashboard", stakeholders: 2,
      quadrants: { manage_closely: 1, keep_satisfied: 1 } });
    expect(v.triggers.map((t) => t.kind)).toContain("initiation_event_declared:initiation_approved");
  });
  it("blocks a channel outside settings, an unowned stakeholder and a disabled PMI unit", () => {
    const v = assessInitiationCommunicationsPlan({ ...plan, channels: ["sms"],
      stakeholders: [{ ...plan.stakeholders[0]!, owner_id: undefined }] }, undefined, { enabled: false, channels: ["in_app"] });
    expect(v.ready).toBe(false);
    expect(v.problems).toEqual(expect.arrayContaining([
      "pmi_communications_disabled", "channel_not_enabled_in_settings:sms", "stakeholder_owner_required:sponsor"]));
  });
  it("blocks duplicates, undeclared approved event and incomplete role audiences", () => {
    const v = assessInitiationCommunicationsPlan({ ...plan,
      events: ["checkpoint"], stakeholders: [plan.stakeholders[0]!, plan.stakeholders[0]!],
      audiences: [{ role: "board_executive", user_ids: ["a", "b"] }] }, undefined, pmi);
    expect(v.ready).toBe(false);
    expect(v.problems).toEqual(expect.arrayContaining([
      "initiation_approved_event_required", "stakeholder_duplicate:sponsor",
      "board_executive_must_be_single"]));
    expect(v.triggers[0]).toMatchObject({ idempotency_key: v.triggers[0]!.dedupe_key,
      message_template: "initiation_communications_plan_blocked" });
  });
  it("settings refuse unknown keys", () => {
    expect(validateInitiationCommunicationsSettings({ nope: true })).toEqual(["nope"]);
    expect(validateInitiationCommunicationsSettings({ min_stakeholders: 3 })).toEqual([]);
  });
});

describe("initiation communications AI draft governance", () => {
  const build = () => buildInitiationCommunicationsAiDraft({
    target_place: "notifications.initiation_plan", target_ref: "INIT-1:comms-plan",
    initiation_card_ref: "INIT-1", project_ref: "P1", plc_gate_ref: "gate-0",
    current: { channels: ["in_app"] }, proposed: { channels: ["in_app", "email"] },
    relations: { initiation_card: ["INIT-1"], stakeholders: ["sponsor"] }, owner_id: "pm",
    dates: { first_checkpoint: "2026-12-21" }, dependencies: ["charter"], evidence_refs: ["stakeholder-register:1"],
    sources: { channels: "inference" }, base_version: 4, proposed_by: "ask",
    settings: { ai_draft_enabled: true },
  });
  const event = { root_event_id: "init-approved-1", kind: "decision" as const, project_ref: "P1",
    period: "2026-12", source_ref: "INIT-1", decision_ref: "gate-0" };
  it("never sends before approval; after approval dispatch planning is dry and deduped by the one planner", () => {
    const d = build();
    expect(d.official).toBe(false);
    expect(d.idempotency_key).toBe(build().idempotency_key);
    expect(() => assertInitiationCommunicationsDraftApproved(d)).toThrow(/no official/);
    expect(() => planInitiationDispatch(d, pmi, event, plan.stakeholders, new Date("2026-12-14T10:00:00Z")))
      .toThrow(/draft_not_approved/);
    const reviewer = { id: "reviewer", kind: "human" as const, permissions: [INITIATION_COMMUNICATIONS_PERMISSIONS.review] };
    const approver = { id: "sponsor", kind: "human" as const, permissions: [INITIATION_COMMUNICATIONS_PERMISSIONS.approve] };
    expect(() => transitionInitiationCommunicationsAiDraft(d, "submit_review",
      { id: "ask", kind: "ai", permissions: [INITIATION_COMMUNICATIONS_PERMISSIONS.review] })).toThrow(/ai_cannot_decide/);
    const inReview = transitionInitiationCommunicationsAiDraft(d, "submit_review", reviewer);
    expect(() => transitionInitiationCommunicationsAiDraft(inReview, "approve", approver, 8)).toThrow(/draft_stale/);
    const approved = transitionInitiationCommunicationsAiDraft(inReview, "approve", approver, 4);
    const planned = planInitiationDispatch(approved, pmi, event, plan.stakeholders, new Date("2026-12-14T10:00:00Z"));
    expect(planned.problems).toEqual([]);
    expect(planned.messages.length).toBeGreaterThan(0);
    expect(transitionInitiationCommunicationsAiDraft(approved, "undo", approver).revert_patch)
      .toEqual({ channels: ["in_app"] });
  });
});

describe("persisted initiation communications draft store contract (12224)", () => {
  it("stored initiation settings default with AI drafts off", () => {
    expect(effectiveInitiationCommunicationsSettings(undefined).ai_draft_enabled).toBe(false);
    expect(effectiveInitiationCommunicationsSettings({ ai_draft_enabled: true }).ai_draft_enabled).toBe(true);
  });
});
