import { describe, expect, it } from 'vitest';
import { benchmarkRank, capabilityGap, contractor360Score, coverageOverlaps, engagementQuadrant, haversineKm } from '../src/portfolio-insight/portfolio-insight.rules';
describe('portfolio insight pack (10947)', () => {
  it('places stakeholders in influence/interest quadrants', () => {
    expect(engagementQuadrant(5, 4)).toBe('manage_closely');
    expect(engagementQuadrant(5, 1)).toBe('keep_satisfied');
    expect(engagementQuadrant(1, 5)).toBe('keep_informed');
    expect(engagementQuadrant(null, null)).toBe('monitor');
  });
  it('ranks internal benchmarks with median and best gaps', () => {
    const rows = benchmarkRank([{ scopeRef: 'R1', value: 30 }, { scopeRef: 'R2', value: 20 }], false);
    expect(rows[0]).toMatchObject({ scopeRef: 'R2', rank: 1, gapToMedian: -5, gapToBest: 0 });
    expect(rows[1]).toMatchObject({ scopeRef: 'R1', rank: 2, gapToBest: 10 });
  });
  it('computes capability gaps and the contractor 360 score', () => {
    expect(capabilityGap(2, 4)).toBe(2); expect(capabilityGap(4, null)).toBe(0);
    expect(contractor360Score({ qualityTotal: 3, qualityFailed: 1, snagsTotal: 0, snagsOverdue: 0, issuesOpen: 0, contractsActive: 1 })).toBe(86.7);
    expect(contractor360Score({ qualityTotal: 1, qualityFailed: 0, snagsTotal: 0, snagsOverdue: 0, issuesOpen: 0, contractsActive: 1 })).toBeNull();
  });
  it('judges coverage overlap by distance and radius', () => {
    expect(haversineKm({ lat: 32.9, lon: 13.2 }, { lat: 32.9, lon: 13.2 })).toBe(0);
    expect(coverageOverlaps({ lat: 32.9, lon: 13.2, radiusKm: 5 }, { lat: 32.95, lon: 13.2, radiusKm: 5 })).toBe(true);
    expect(coverageOverlaps({ lat: 32.9, lon: 13.2, radiusKm: 1 }, { lat: 33.9, lon: 13.2, radiusKm: 1 })).toBe(false);
  });
});
