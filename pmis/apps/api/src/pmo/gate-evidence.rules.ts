/**
 * DOM-07 gate evidence per key: pure rules shared by the panel and the
 * tests. A key is covered only by a document naming that exact key; the
 * SQL guard repeats the check.
 */
export interface EvidenceRow {
  evidence_key: string | null;
  document_file_id: string | null;
}

export function missingEvidenceKeys(
  requiredKeys: string[],
  rows: EvidenceRow[],
): string[] {
  const covered = new Set(
    rows
      .filter((r) => r.evidence_key && r.document_file_id)
      .map((r) => r.evidence_key as string),
  );
  return [...new Set(requiredKeys)].filter((k) => !covered.has(k)).sort();
}

export function evidenceComplete(
  requiredKeys: string[],
  rows: EvidenceRow[],
): boolean {
  return missingEvidenceKeys(requiredKeys, rows).length === 0;
}
