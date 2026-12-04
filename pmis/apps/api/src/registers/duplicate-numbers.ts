/**
 * B2: the number fields that are warned about when another record already holds the same value (warn only, nothing is refused).
 * Procurement: PR No. and PO / WO No.; Grid power: its PR No. (Optical fiber reads its PR No. from Procurement, so it is not checked again).
 */
export const DUPLICATE_WARNED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  procurement: ['pr_no', 'po_wo_no'],
  grid_power: ['pr_no'],
};

/** The comparison form of a typed number: trimmed, case-insensitive. Empty or non-text values are never compared. */
export function normaliseNumber(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}
