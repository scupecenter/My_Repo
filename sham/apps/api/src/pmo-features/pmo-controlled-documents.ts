/**
 * Controlled documents consume the ONE documents / e-sign vocabulary
 * (src/engines/document-esign.ts, carrier #4028): a controlled document IS a
 * document slot, named by its `slot:<uuid>` reference, and any e-sign
 * envelope over it moves forward only through ESIGN_TRANSITIONS. This
 * adapter only shapes slot rows with that reference; it keeps no document
 * store of its own (the pmo_controlled_documents_json door reads
 * document_slots, and writes stay in the document centre).
 */
import {
  canTransitionEsign,
  formatDocumentRef,
  parseDocumentRef,
  type EsignState,
} from "../engines/document-esign";

export interface ControlledDocumentRow {
  id?: unknown;
  [key: string]: unknown;
}

/** The canonical slot reference for a controlled-document row, or null. */
export function controlledDocumentRef(row: ControlledDocumentRow): string | null {
  if (typeof row.id !== "string") return null;
  const ref = formatDocumentRef({ kind: "slot", slotId: row.id.toLowerCase() });
  return parseDocumentRef(ref).kind === "slot" ? ref : null;
}

/** Shape the door payload: every document row gains its slot: reference. */
export function withControlledDocumentRefs<T extends Record<string, unknown>>(payload: T): T {
  const documents = payload.documents;
  if (!Array.isArray(documents)) return payload;
  return {
    ...payload,
    documents: documents.map((row) =>
      row && typeof row === "object"
        ? { ...(row as ControlledDocumentRow), document_ref: controlledDocumentRef(row as ControlledDocumentRow) }
        : row,
    ),
  };
}

/** Forward-only envelope check, delegated to the one e-sign vocabulary. */
export function controlledDocumentEsignCanMove(from: EsignState, to: EsignState): boolean {
  return canTransitionEsign(from, to);
}
