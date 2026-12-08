/**
 * B2: the number columns that are warned about when another record already holds the same value (warn only, nothing is refused) are the columns flagged
 * register_fields.warn_duplicates (8005, Settings > Register columns). Only the comparison form lives here.
 */

/** The comparison form of a typed number: trimmed, case-insensitive. Empty or non-text values are never compared. */
export function normaliseNumber(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}
