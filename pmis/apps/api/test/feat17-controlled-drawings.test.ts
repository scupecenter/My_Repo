import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canIssueForConstruction, isSuperseded, latestApprovedOnly, overdueAnswers,
  partiesHoldingOlder, qrCheckPayload,
} from '../src/documents/controlled-drawings';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312312_feat17_controlled_drawings.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312312_feat17_controlled_drawings/migration.sql'),
  'utf8');

const revA = {
  id: 'a', slotId: 's1', revisionCode: 'A', suitabilityCode: 'FOR_CONSTRUCTION',
  isCurrent: false, state: 'superseded' as const,
};
const revB = {
  id: 'b', slotId: 's1', revisionCode: 'B', suitabilityCode: 'FOR_CONSTRUCTION',
  isCurrent: true, state: 'approved' as const,
};

describe('FEAT-17 controlled drawings', () => {
  it('accept: Rev A holder gets Rev B automatically and must confirm', () => {
    const parties = partiesHoldingOlder([revA, revB],
      [{ partyId: 'contractor-1', fileId: 'a', answer: 'acknowledged' }], 'b');
    expect(parties).toEqual(['contractor-1']);
    expect(overdueAnswers([{ answer: 'pending', dueAt: '2026-12-01' }], '2026-12-31')).toBe(1);
  });

  it('accept: opening Rev A shows superseded; register is latest approved only', () => {
    expect(isSuperseded(revA)).toBe(true);
    expect(latestApprovedOnly([revA, revB]).map((f) => f.id)).toEqual(['b']);
    expect(qrCheckPayload('b', 'B')).toContain('revision=B');
  });

  it('an open RFI blocks for construction', () => {
    expect(canIssueForConstruction(1)).toBe(false);
    expect(canIssueForConstruction(0)).toBe(true);
  });

  it('migration+mirror identical; revision, suitability, transmittals, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'revision_code', 'suitability_code', 'discipline', 'originator_party_id',
      'drawing_suitability_codes', 'drawing_disciplines', 'transmittal_items',
      'transmittal_receipts', 'drawing_rfis', 'drawing_issue', 'AS_BUILT',
      'documents.control', '"enabled":false', 'DESIGN_ENG', 'QUALITY_MANAGER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});
