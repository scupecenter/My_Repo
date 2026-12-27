import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERP_MOBILE_SUMMARY_PATH, erpMobileSummaryCard, fetchErpMobileSummary } from './erp-summary.js';

describe('erp mobile summary (#3336)', () => {
  it('shapes counts only and reads the mobile-summary door', async () => {
    const card = erpMobileSummaryCard({
      kind: 'erp', enabled: true, provider: 'sap', items: 12,
      entities: [{ entity: 'invoices', count: 3 }, { entity: 'vendors', count: 2 }],
      entity_records: 5, dead_letters: 1, outbox_pending: 4,
    });
    assert.equal(card.visible, true);
    assert.equal(card.provider, 'sap');
    assert.equal(card.entityRecords, 5);
    assert.equal(card.deadLetters, 1);
    let seen = '';
    const fetched = await fetchErpMobileSummary(async (path) => {
      seen = path;
      return { kind: 'erp', enabled: false, provider: 'odoo', items: 0, entities: [], entity_records: 0, dead_letters: 0, outbox_pending: 0 };
    });
    assert.equal(seen, ERP_MOBILE_SUMMARY_PATH);
    assert.equal(seen, '/integrations/erp/mobile-summary');
    assert.equal(fetched.visible, false);
  });

  it('malformed or disabled summaries hide and never invent counts', () => {
    assert.equal(erpMobileSummaryCard(null).visible, false);
    assert.equal(erpMobileSummaryCard({ kind: 'erp', enabled: true, items: -3 }).items, 0);
    assert.deepEqual(erpMobileSummaryCard({}).entities, []);
  });
});
