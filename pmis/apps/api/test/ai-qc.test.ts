import { describe, expect, it } from 'vitest';
import { evaluateOutputQc, evaluateQc, QC_DEFAULTS } from '../src/ai/ai-qc';

/** AI-04 unified QC: completeness, contradiction, duplicate, anomaly, evidence; severity + quarantine; never auto final approval. */
describe('AI QC (AI-04)', () => {
  it('is off by default in the shipped defaults', () => {
    expect(QC_DEFAULTS.enabled).toBe(false);
    expect(QC_DEFAULTS.quarantine_on_blocker).toBe(true);
  });
  it('catches missing, contradictory, duplicate and evidence-free records as blockers and quarantines them', () => {
    const r = evaluateQc([
      { id: 'a', fields: { code: 'X1', starts_at: '2026-01-02', ends_at: '2026-01-01', total: 10, part1: 4, part2: 5 }, evidence: ['doc-1'] },
      { id: 'b', fields: { code: 'X1' } },
      { id: 'c', fields: { code: 'X2', total: 9, part1: 4, part2: 5 }, evidence: ['doc-2'] },
    ], { enabled: true, required_fields: ['code', 'owner'], duplicate_keys: ['code'], sum_checks: [{ total: 'total', parts: ['part1', 'part2'] }] });
    expect(r.decision).toBe('blocked');
    expect(r.auto_final_approval).toBe(false);
    expect(r.human_decision_required).toBe(true);
    expect(r.quarantined).toContain('a');
    expect(r.quarantined).toContain('b');
    expect(r.findings.some((f) => f.rule === 'contradiction')).toBe(true);
    expect(r.findings.some((f) => f.rule === 'duplicate')).toBe(true);
    expect(r.findings.some((f) => f.rule === 'evidence')).toBe(true);
    expect(r.findings.some((f) => f.rule === 'completeness')).toBe(true);
  });
  it('flags an outlier and stale data as warnings for review, never deleting', () => {
    const recs = Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, fields: { amount: 100 + i }, evidence: ['e'] }));
    recs.push({ id: 'big', fields: { amount: 100000 }, evidence: ['e'] });
    const r = evaluateQc(recs, { enabled: true, numeric_ranges: { amount: { min: 0 } }, anomaly_z: 2 });
    expect(r.findings.some((f) => f.rule === 'anomaly' && f.record_id === 'big' && f.severity === 'warning')).toBe(true);
    const stale = evaluateQc([{ id: 's', fields: {}, evidence: ['e'], updated_at: '2026-01-01T00:00:00Z' }],
      { enabled: true, max_age_hours: 24 }, new Date('2026-01-03T00:00:00Z'));
    expect(stale.findings.some((f) => f.rule === 'freshness')).toBe(true);
  });
  it('output QC blocks an unreconciled total and an uncited number', () => {
    expect(evaluateOutputQc({ total: 10, parts: [4, 5], numbers: [{ value: 10 }] }).decision).toBe('blocked');
    expect(evaluateOutputQc({ total: 9, parts: [4, 5], numbers: [{ value: 9, citation: 'q-1' }] }).decision).toBe('pass');
  });
  it('clean records pass with no quarantine', () => {
    const r = evaluateQc([{ id: 'ok', fields: { code: 'A', owner: 'u1' }, evidence: ['d'] }],
      { enabled: true, required_fields: ['code', 'owner'] });
    expect(r.decision).toBe('pass');
    expect(r.quarantined).toEqual([]);
  });
});
