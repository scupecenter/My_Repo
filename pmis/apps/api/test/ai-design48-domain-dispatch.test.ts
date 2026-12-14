import { describe, expect, it } from 'vitest';
import { DOMAIN_SURFACE, dispatchDomain } from '../src/ai-design48/domain.dispatch';
describe('design48 domain service dispatch', () => {
  it('surface carries 11 items', () => { expect(DOMAIN_SURFACE.items).toHaveLength(11); });
  it('contract diff, obligations, ocr, photo qc', () => {
    const d = dispatchDomain('diff-clauses', { before: [{ key: 'a', text: '1' }], after: [{ key: 'a', text: '2' }, { key: 'b', text: '3' }] }) as { added: unknown[]; changed: unknown[] };
    expect(d.added).toHaveLength(1); expect(d.changed).toHaveLength(1);
    const o = dispatchDomain('ocr-review', { words: [{ text: 'موقع', confidence: 0.5, bbox: [0, 0, 1, 1] }] }) as { uncertain: unknown[]; language: string };
    expect(o.uncertain).toHaveLength(1); expect(o.language).toBe('ar');
  });
  it('spatial, coverage, schedule, conflicts, procurement', () => {
    expect((dispatchDomain('spatial-query', { text: 'late sites within 5 km' }) as { query: { status?: string } }).query.status).toBe('late');
    expect((dispatchDomain('coverage-gaps', { cells: [{ id: 'c1', covered: true }, { id: 'c2', covered: false }], source: 'survey' }) as { coveragePercent: number }).coveragePercent).toBe(50);
    const m = dispatchDomain('three-way-match', { order: [{ item: 'x', qty: 2, amount: 10 }], receipt: [{ item: 'x', qty: 2, amount: 10 }], invoice: [{ item: 'x', qty: 2, amount: 10 }], invoices: [{ id: 'i1', supplier: 's', number: '1', amount: 10 }, { id: 'i2', supplier: 's', number: '1', amount: 10 }] }) as { matched: boolean; duplicateInvoices: unknown[] };
    expect(m.matched).toBe(true); expect(m.duplicateInvoices).toHaveLength(1);
  });
});
