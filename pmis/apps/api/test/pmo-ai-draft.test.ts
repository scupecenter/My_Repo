import { describe, expect, it } from "vitest";
import {
  aiDraftDiff, aiDraftErrors, aiDraftFingerprint, aiDraftTransitionErrors,
  type AiDraft,
} from "../src/pmo-benefits/ai-draft.rules";

const draft: AiDraft = {
  kind: "business_case", place: "pmo_business_cases/00000000-0000-4000-8000-000000000001",
  values: { rationale: "Draft rationale", recommended_key: "build" },
  attributes: { locale: "ar" }, relations: [{ type: "project", ref: "projects/1" }],
  owner_id: "u1", due_date: "2027-01-01", evidence: ["Demand record"],
  sources: [{ ref: "demand/1", title: "Demand" }], context_refs: ["demand/1"],
  idempotency_key: "draft-key-0001",
};

describe("AI draft for business case, plan and document", () => {
  it("accepts an authorised, sourced, placed draft and refuses outside context", () => {
    expect(aiDraftErrors(draft)).toEqual([]);
    expect(aiDraftErrors({ ...draft, sources: [{ ref: "secret/9" }] }))
      .toContain("source_outside_authorised_context:secret/9");
    expect(aiDraftErrors({ ...draft, context_refs: [], sources: [] }))
      .toEqual(expect.arrayContaining(["authorised_context_required", "sources_required"]));
  });
  it("diffs field by field and fingerprints deterministically", () => {
    expect(aiDraftDiff({ rationale: "Old", extra: 1 }, draft.values)).toEqual([
      { field: "extra", before: 1, after: null, change: "removed" },
      { field: "rationale", before: "Old", after: "Draft rationale", change: "changed" },
      { field: "recommended_key", before: null, after: "build", change: "added" },
    ]);
    expect(aiDraftFingerprint(draft)).toBe(aiDraftFingerprint({ ...draft }));
    expect(aiDraftFingerprint(draft)).not.toBe(aiDraftFingerprint({ ...draft, place: "documents/x" }));
  });
  it("never commits, sends or approves before an authorised person", () => {
    expect(aiDraftTransitionErrors({ from: "draft", to: "applied", actor_id: "u2",
      created_by: "u1", can_review: true, can_approve: true }))
      .toContain("transition_not_allowed:draft->applied");
    expect(aiDraftTransitionErrors({ from: "in_review", to: "approved", actor_id: "u1",
      created_by: "u1", can_review: true, can_approve: true })).toContain("approver_is_creator");
    expect(aiDraftTransitionErrors({ from: "in_review", to: "approved", actor_id: "u2",
      created_by: "u1", can_review: true, can_approve: false })).toContain("approve_permission_required");
    expect(aiDraftTransitionErrors({ from: "approved", to: "applied", actor_id: "u2",
      created_by: "u1", can_review: true, can_approve: true })).toEqual([]);
    expect(aiDraftTransitionErrors({ from: "applied", to: "undone", actor_id: "u2",
      created_by: "u1", can_review: true, can_approve: true })).toEqual([]);
  });
});
