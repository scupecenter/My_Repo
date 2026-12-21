import { describe, expect, it } from 'vitest';
import { GOV52_OPS, gov52Decide } from '../src/ai-governance52/governance52.dispatch';

const cfg = { approvedRegions: ['local'], maxQueryRows: 1000, maxQueryCost: 10 };

describe('governance52 operations', () => {
  it('covers 52 items with typed fields, one operation each', () => {
    expect(GOV52_OPS).toHaveLength(52);
    expect(new Set(GOV52_OPS.map((o) => o.item)).size).toBe(52);
    for (const op of GOV52_OPS) expect(op.fields.length).toBeGreaterThan(0);
  });
  it('blocks a model change below the golden threshold', () => {
    expect(gov52Decide('gate', { goldenScore: 80, threshold: 90, reviewer: 'qa' }, cfg, []).decision).toBe('blocked');
    expect(gov52Decide('gate', { goldenScore: 95, threshold: 90, reviewer: 'qa' }, cfg, []).decision).toBe('publish-allowed');
  });
  it('routes sensitive work local-first with no silent failover', () => {
    const r = gov52Decide('route', { sensitivity: 'highly-sensitive' }, cfg, []);
    expect(r.decision).toBe('local-first'); expect(r.silentFailover).toBe(false);
  });
  it('blocks unreconciled QC output and quarantines failed input checks', () => {
    expect(gov52Decide('qc', { metric: 'sites', reported: 10, recomputed: 9 }, cfg, []).decision).toBe('blocking');
    expect(gov52Decide('qc', { entity: 'site', checks: 'name:pass\nregion:fail' }, cfg, []).decision).toBe('quarantined');
  });
  it('never auto-applies a QC correction', () => {
    const r = gov52Decide('correction', { recordType: 'site', recordId: 's1', before: 'a', after: 'b' }, cfg, []);
    expect(r.decision).toBe('draft-awaiting-approval'); expect(r.autoApplied).toBe(false);
  });
  it('enforces budget, query limits, residency and file quarantine', () => {
    expect(gov52Decide('budget', { capability: 'ask', used: 100, limit: 100 }, cfg, []).decision).toBe('hard-stop');
    expect(gov52Decide('queryplan', { metric: 'm', estimatedRows: 2000, estimatedCost: 1 }, cfg, []).decision).toBe('blocked-over-limit');
    expect(gov52Decide('residency', { sensitivity: 'sensitive', region: 'elsewhere', provider: 'p' }, cfg, []).decision).toBe('blocked-out-of-region');
    expect(gov52Decide('filescan', { fileName: 'x.exe', sizeMb: 1, sha256: 'abc' }, cfg, []).decision).toBe('quarantined');
  });
  it('detects secrets without storing them and escapes model output', () => {
    const r = gov52Decide('secrets', { context: 'api_key=xyz' }, cfg, []);
    expect(r.decision).toBe('secret-detected-blocked'); expect(r.secretStored).toBe(false);
    expect(String(gov52Decide('sanitise', { output: '<script>1</script>', destination: 'display' }, cfg, []).escapedPreview)).not.toContain('<script>');
  });
  it('policy evaluation uses the real grants only', () => {
    expect(gov52Decide('policy', { capability: 'ask', action: 'edit', module: 'quality' }, cfg, ['quality.edit']).decision).toBe('allowed');
    expect(gov52Decide('policy', { capability: 'ask', action: 'edit', module: 'quality' }, cfg, []).decision).toBe('denied');
  });
});
