import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Item 13 (retention half): disposal only by approval, legal hold overrides, a signed copy is never disposed. */
const root = resolve(__dirname, "../../..");
const mig = readFileSync(resolve(root, "apps/api/prisma/migrations/1515_library_retention/migration.sql"), "utf8");
const mirror = readFileSync(resolve(root, "db/sql/1515_library_retention.sql"), "utf8");

describe("library disposal by approval (1515, item 13)", () => {
  it("the mirror is byte-identical", () => expect(mirror).toBe(mig));
  it("legal hold wins before signed, at request, decision and execution", () => {
    expect(mig).toContain("doc_legal_hold_on_file");
    expect(mig).toContain("doc_legal_hold_on_site");
    expect(mig.match(/library_disposal_block_reason\(c\.slot_id, c\.file_id\)/g)).toHaveLength(2);
    expect(mig).toContain("library_disposal_block_reason(p_slot, f.id)");
  });
  it("a signed copy is never disposed and execution withdraws, never hard-deletes", () => {
    expect(mig).toContain("doc_file_marked(p_file, 'signed')");
    expect(mig).toContain("A signed copy is never disposed.");
    expect(mig).toContain("withdrawn_at = clock_timestamp()");
    expect(mig).not.toMatch(/DELETE FROM public\.document_files/);
  });
  it("second-person approval and per-type settings are enforced", () => {
    expect(mig).toContain("require_second_approval");
    expect(mig).toContain("The requester cannot approve their own disposal request.");
    expect(mig).toContain("disposal_enabled");
  });
  it("a later legal hold blocks open cases by trigger and notifies centrally", () => {
    expect(mig).toContain("CREATE TRIGGER library_disposal_hold_guard AFTER INSERT ON public.legal_holds");
    expect(mig).toContain("Disposal blocked by a legal hold");
  });
});
