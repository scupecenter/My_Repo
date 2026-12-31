import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bidTotal, bidsSealed, compareByBoqLine, threeWayMatch,
  twoPersonOpening, weightedAwardScore,
} from '../src/contractors/tender-bids.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312605_dom25_rfq_bids_award.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312605_dom25_rfq_bids_award/migration.sql'),
  'utf8');

const lines = [
  { party_id: 'a', item_text: 'Tower steel', qty: 10, unit_price: 100 },
  { party_id: 'b', item_text: 'Tower steel', qty: 10, unit_price: 110 },
  { party_id: 'c', item_text: 'Tower steel', qty: 10, unit_price: 300 },
  { party_id: 'a', item_text: 'Foundation', qty: 1, unit_price: 500 },
  { party_id: 'b', item_text: 'Foundation', qty: 1, unit_price: 520 },
  { party_id: 'c', item_text: 'Foundation', qty: 1, unit_price: 540 },
];

describe('DOM-25 RFQ, bids, comparison and award scoring', () => {
  it('three bids compare by BOQ line with lowest and outlier marks', () => {
    const grid = compareByBoqLine(lines);
    const steel = grid.find((g) => g.item_text === 'Tower steel');
    expect(steel?.lowest_price).toBe(100);
    expect(steel?.prices[0]?.is_lowest).toBe(true);
    expect(steel?.prices.find((p) => p.party_id === 'c')?.is_outlier).toBe(true);
    expect(bidTotal(lines.filter((l) => l.party_id === 'a'))).toBe(1500);
    expect(weightedAwardScore(80, 90)).toBe(83);
  });

  it('bids stay sealed until closing and two persons open them', () => {
    expect(bidsSealed('2027-01-10', '2027-01-09', false)).toBe(true);
    expect(bidsSealed('2027-01-10', '2027-01-10', true)).toBe(false);
    expect(twoPersonOpening('u1', 'u2')).toBe(true);
    expect(twoPersonOpening('u1', 'u1')).toBe(false);
    expect(twoPersonOpening('u1', '')).toBe(false);
  });

  it('the 3-way match refuses an over-billed invoice', () => {
    expect(threeWayMatch(1000, 1000, 1000)).toBe('matched');
    expect(threeWayMatch(1000, 900, 900)).toBe('variance');
    expect(threeWayMatch(1000, 1000, 1100)).toBe('refused');
  });

  it('migration+mirror identical; invites, sealed bids, PO, match, OFF', () => {
    expect(mirror).toBe(sql);
    for (const s of [
      'tender_invites', 'tender_bids', 'tender_bid_lines',
      'contract_boq_ref', 'tender_bid_openings', 'tender_po_drafts',
      'tender_order_matches', 'tender_bid_compare', 'vendor_scorecard_value',
      'minimum_bids', 'threshold_for_tender', 'two different persons',
    ]) {
      expect(sql).toContain(s);
    }
  });
});
