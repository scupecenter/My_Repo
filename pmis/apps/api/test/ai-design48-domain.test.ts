import { describe, expect, it } from 'vitest';
import { coverageGaps, diffClauses, duplicateInvoices, haversineKm, obligationAlerts, ocrReview, parseSpatialQuery, photoQc, resourceConflicts, scheduleProposal, syncDecision, threeWayMatch } from '../src/ai-design48/domain';
describe('design48 domain', () => {
  it('AI-06.02/03/06 diff, approved obligation alerts, OCR uncertainty', () => {
    const d = diffClauses([{ key: 'a', text: 'x', value: 1 }], [{ key: 'a', text: 'x', value: 2 }, { key: 'b', text: 'y' }]);
    expect(d.changed).toHaveLength(1); expect(d.added).toHaveLength(1);
    const alerts = obligationAlerts([
      { id: 'o1', contractId: 'c1', kind: 'expiry', dueAt: '2026-12-20T00:00:00Z', approved: true, ownerId: 'u1' },
      { id: 'o2', contractId: 'c1', kind: 'renewal', dueAt: '2026-12-20T00:00:00Z', approved: false, ownerId: 'u1' },
    ], '2026-12-14T00:00:00Z');
    expect(alerts.map((a) => a.id)).toEqual(['o1']);
    expect(ocrReview([{ text: 'عقد', confidence: 0.99, bbox: [0, 0, 1, 1] }, { text: '?', confidence: 0.4, bbox: [1, 0, 2, 1] }]).uncertain).toHaveLength(1);
  });
  it('AI-08.02..05 photo QC, spatial parse, coverage gaps, sync decision', () => {
    const photo = { id: 'p2', hash: 'h1', gps: { lat: 33, lng: 13 }, width: 320, height: 240, exifKeys: ['GPSLatitude', 'Make'] };
    const qc = photoQc(photo, [{ id: 'p1', hash: 'h1', width: 800, height: 600, exifKeys: [] }], { lat: 32, lng: 13, at: '2026-12-14T00:00:00Z' });
    expect(qc.issues).toContain('duplicate-of-prior-photo'); expect(qc.stripExif).toEqual(['GPSLatitude']);
    expect(parseSpatialQuery('late sites within 5 km')).toEqual({ withinKm: 5, status: 'late' });
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeGreaterThan(111);
    expect(coverageGaps([{ id: 'c1', covered: true }, { id: 'c2', covered: false }], 'survey').gaps).toEqual(['c2']);
    expect(syncDecision({ version: 3, updatedAt: '' }, { version: 2, updatedAt: '' })).toBe('push');
    expect(syncDecision({ version: 5, updatedAt: '' }, { version: 2, updatedAt: '' })).toBe('conflict-review');
  });
  it('AI-09.01/03 scheduling, resource conflicts; AI-10.02 three-way match', () => {
    const s = scheduleProposal([
      { id: 'a', durationDays: 2, dependsOn: [], resource: 'r1' },
      { id: 'b', durationDays: 3, dependsOn: ['a'], resource: 'r1' },
    ], '2026-12-14T00:00:00Z');
    expect(s.criticalDays).toBe(5);
    expect(resourceConflicts([
      { resourceId: 'r1', taskId: 'a', from: '2026-12-14', to: '2026-12-16' },
      { resourceId: 'r1', taskId: 'b', from: '2026-12-15', to: '2026-12-17', skill: 'rf' },
    ], { r1: [] })).toHaveLength(2);
    expect(threeWayMatch([{ item: 'x', qty: 2, amount: 100 }], [{ item: 'x', qty: 2, amount: 100 }], [{ item: 'x', qty: 3, amount: 100 }]).matched).toBe(false);
    expect(duplicateInvoices([
      { id: 'i1', supplier: 's', number: '9', amount: 10 }, { id: 'i2', supplier: 's', number: '9', amount: 10 },
    ])).toEqual([['i1', 'i2']]);
  });
});
