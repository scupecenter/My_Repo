import { describe, expect, it } from "vitest";
import { presetPreview, type GateDefinitionRow } from "@/components/GatePolicyEditor";

/** DOM-17: preset preview names creates, updates, deactivations and the
 * evidence rows that will be written; nothing loads evidence-free. */
const current: GateDefinitionRow[] = [
  { gate_key: "plan", sequence: 1, name_en: "Plan", name_ar: "الخطة", portfolio_gate: false,
    entry_evidence: [], exit_evidence: [], quorum_policy_id: null, is_active: true },
  { gate_key: "legacy", sequence: 2, name_en: "Legacy", name_ar: "قديم", portfolio_gate: false,
    entry_evidence: [], exit_evidence: [], quorum_policy_id: null, is_active: true },
];
describe("DOM-17 preset preview", () => {
  it("splits create/update/deactivate and counts evidence", () => {
    const p = presetPreview([
      { gate_key: "plan", entry_evidence: [{ key: "a", label_en: "A" }], exit_evidence: [{ key: "b", label_en: "B" }] },
      { gate_key: "close", entry_evidence: [{ key: "c", label_en: "C" }], exit_evidence: [] },
    ], current);
    expect(p.create).toEqual(["close"]);
    expect(p.update).toEqual(["plan"]);
    expect(p.deactivate).toEqual(["legacy"]);
    expect(p.evidenceRows).toBe(3);
  });
});
