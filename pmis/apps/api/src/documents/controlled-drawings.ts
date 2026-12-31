// FEAT-17: controlled drawings rules. Pure mirrors of the SQL doors:
// an open RFI blocks "for construction", a superseded revision is bannered,
// and approving Rev B creates a transmittal to every party holding Rev A
// who must then confirm receipt.

export const SUITABILITY_CODES = [
  'WIP', 'FOR_COORDINATION', 'FOR_INFORMATION', 'FOR_REVIEW',
  'FOR_CONSTRUCTION', 'AS_BUILT',
] as const;
export const DISCIPLINES = [
  'CIVIL', 'STRUCTURAL', 'ELECTRICAL', 'TELECOM', 'RF', 'MECHANICAL', 'ARCHITECTURAL',
] as const;

export interface DrawingFile {
  id: string;
  slotId: string;
  revisionCode: string | null;
  suitabilityCode: string | null;
  isCurrent: boolean;
  state: 'draft' | 'approved' | 'issued' | 'superseded';
}

export function isSuperseded(file: DrawingFile): boolean {
  return !file.isCurrent || file.state === 'superseded';
}

export function canIssueForConstruction(openRfiCount: number): boolean {
  return openRfiCount === 0;
}

export interface Receipt { partyId: string; fileId: string; answer: string }

/** Parties who received an older revision of the same slot and must get
 *  the new revision automatically. */
export function partiesHoldingOlder(
  files: DrawingFile[], receipts: Receipt[], newFileId: string,
): string[] {
  const next = files.find((f) => f.id === newFileId);
  if (!next) return [];
  const olderIds = new Set(
    files.filter((f) => f.slotId === next.slotId && f.id !== newFileId).map((f) => f.id),
  );
  return [...new Set(receipts.filter((r) => olderIds.has(r.fileId)).map((r) => r.partyId))];
}

export function latestApprovedOnly(files: DrawingFile[]): DrawingFile[] {
  return files.filter((f) => f.isCurrent && (f.state === 'approved' || f.state === 'issued'));
}

export function overdueAnswers(
  receipts: Array<{ answer: string; dueAt: string | null }>, today: string,
): number {
  return receipts.filter((r) => r.answer === 'pending' && r.dueAt !== null && r.dueAt < today).length;
}

export function qrCheckPayload(fileId: string, revisionCode: string | null): string {
  return `/documents/register?file=${fileId}&revision=${revisionCode ?? ''}`;
}
