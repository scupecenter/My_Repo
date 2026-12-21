/**
 * Controlled documents on the one documents / e-sign vocabulary (#4028):
 * slot: references and forward-only envelope states, pure.
 */
import { describe, expect, it } from "vitest";
import {
  controlledDocumentEsignCanMove,
  controlledDocumentRef,
  withControlledDocumentRefs,
} from "../src/pmo-features/pmo-controlled-documents";

const SLOT = "123e4567-e89b-12d3-a456-426614174000";

describe("pmo controlled documents adapter", () => {
  it("names a controlled document by its slot: reference", () => {
    expect(controlledDocumentRef({ id: SLOT })).toBe(`slot:${SLOT}`);
    expect(controlledDocumentRef({ id: "not-a-uuid" })).toBe(null);
    expect(controlledDocumentRef({})).toBe(null);
  });

  it("shapes the door payload without dropping rows", () => {
    const out = withControlledDocumentRefs({
      documents: [{ id: SLOT, status: "controlled" }, { id: "x" }],
      total: 2,
    });
    expect(out.total).toBe(2);
    expect(out.documents[0]).toMatchObject({ document_ref: `slot:${SLOT}` });
    expect(out.documents[1]).toMatchObject({ document_ref: null });
  });

  it("envelope states move forward only", () => {
    expect(controlledDocumentEsignCanMove("draft", "sent")).toBe(true);
    expect(controlledDocumentEsignCanMove("signed", "sent")).toBe(false);
    expect(controlledDocumentEsignCanMove("sent", "draft")).toBe(false);
  });
});
