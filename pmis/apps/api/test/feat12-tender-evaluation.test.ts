import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  awardApprovalLevel, invitationEligible, pricesVisible, savingVsEstimate,
  weightedTotal, type Criterion,
} from '../src/contractors/tender-evaluation';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312310_feat12_tender_evaluation.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312310_feat12_tender_evaluation/migration.sql'),
  'utf8');

const criteria: Criterion[] = [
  { id: 'tech', kind: 'technical', weight: 70, min_score: 60, max_score: 100 },
  { id: 'exp', kind: 'technical', weight: 30, min_score: null, max_score: 100 },
];

describe('FEAT-12 tender evaluation and award', () => {
  it('weighted totals match a hand check', () => {
    const r = weightedTotal('b1', criteria, [
      { bidder_id: 'b1', criterion_id: 'tech', score: 80 },
      { bidder_id: 'b1', criterion_id: 'exp', score: 90 },
    ]);
    // (80*70 + 90*30) / 100 = 83
    expect(r.weighted).toBe(83);
    expect(r.belowMinimum).toBe(false);
    const low = weightedTotal('b2', criteria, [
      { bidder_id: 'b2', criterion_id: 'tech', score: 50 },
      { bidder_id: 'b2', criterion_id: 'exp', score: 90 },
    ]);
    expect(low.belowMinimum).toBe(true);
  });

  it('an evaluator cannot see prices before technical close', () => {
    expect(pricesVisible(null)).toBe(false);
    expect(pricesVisible('2026-12-01T10:00:00Z')).toBe(true);
  });

  it('an award over the limit needs the higher approver', () => {
    expect(awardApprovalLevel(50000, 100000, 1000000)).toBe('proc_team');
    expect(awardApprovalLevel(500000, 100000, 1000000)).toBe('steering');
    expect(awardApprovalLevel(5000000, 100000, 1000000)).toBe('higher');
    expect(savingVsEstimate(120000, 100000)).toBe(20000);
  });

  it('invitation list comes from valid qualifications only', () => {
    const q = { category: 'civil', region: 'west', value_limit: 500000,
      valid_from: '2026-01-01', valid_to: '2027-01-01', state: 'valid' };
    expect(invitationEligible(q, { category: 'civil', region: 'west',
      value: 300000, date: '2026-12-01' })).toBe(true);
    expect(invitationEligible(q, { category: 'civil', value: 900000,
      date: '2026-12-01' })).toBe(false);
    expect(invitationEligible({ ...q, state: 'expired' },
      { category: 'civil', date: '2026-12-01' })).toBe(false);
  });

  it('migration+mirror identical; sealed prices, delegation, outputs, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const t of ['tender_lots', 'tender_bidders', 'tender_criteria',
      'tender_scores', 'tender_prices', 'tender_clarifications',
      'supplier_qualifications', 'tender_awards', 'tender_award_outputs',
      'tender_notices']) {
      expect(sql).toContain(t);
    }
    expect(sql).toContain('prices_sealed');
    expect(sql).toContain('pending_higher_approval');
    expect(sql).toContain('unqualified supplier is refused');
    expect(sql).toContain('procurement.tendering');
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('SECURITY DEFINER');
  });
});
