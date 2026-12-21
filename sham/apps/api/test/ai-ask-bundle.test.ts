import { describe, expect, it } from 'vitest';
import { applyContext, buildBundle, clarificationFor, type AskContext } from '../src/ai/ai-ask-bundle';
import type { AiRecordView } from '../src/ai/ai-reader.service';

/** AI-02 / ASK / INT-02 pure bundle rules (carrier #3810): deterministic table/chart/plan, openable citations,
 *  clarification instead of guessing, filters and period applied to records already read as the caller. */
const rec = (kind: AiRecordView['kind'], id: string, fields: AiRecordView['fields']): AiRecordView => ({ kind, id, display: `${kind} ${id}`, fields });
const ctx = (over: Partial<AskContext> = {}): AskContext => ({ surface: 'record', selection: [], filters: {}, ...over });

describe('ask bundle (AI-02/ASK/INT-02)', () => {
  it('every chart number and table row traces to an openable citation', () => {
    const records = [rec('company', 'c1', [{ code: 'name', value: 'Acme' }]), rec('task', 't1', [{ code: 'state', value: 'open' }])];
    const b = buildBundle({ requestId: 'r1', answer: 'a', records, context: ctx(), state: {}, limit: 20, semantic: false, clarification: null, proposalsEnabled: true, hasSession: true });
    expect(b.execution_status).toBe('answered');
    expect(b.citations.map((c) => c.open.api)).toEqual(['/ai/records/company/c1', '/ai/records/task/t1']);
    expect(b.citations[0]!.open.web).toBe('/companies/c1');
    for (const s of b.chart.series) {
      expect(s.value).toBe(s.citation_ids.length);
      for (const id of s.citation_ids) expect(b.citations.some((c) => c.citation_id === id)).toBe(true);
    }
    for (const row of b.table.rows) expect(b.citations.some((c) => c.citation_id === row.citation_id)).toBe(true);
    expect(b.plan.records_read).toBe(2);
    expect(b.proposed_actions.map((a) => a.kind)).toEqual(['task', 'report', 'decision']);
  });

  it('no records is declared no_evidence, never invented; proposals need a session', () => {
    const b = buildBundle({ requestId: 'r1', answer: 'a', records: [], state: {}, limit: 20, semantic: false, clarification: null, proposalsEnabled: true, hasSession: false });
    expect(b.execution_status).toBe('no_evidence');
    expect(b.qc_warnings.map((w) => w.code)).toContain('no_evidence');
    expect(b.proposed_actions).toEqual([]);
  });

  it('ambiguous correction / period / comparison clarify first; an answer closes the gate', () => {
    expect(clarificationFor('Please fix the number', ctx(), undefined)?.code).toBe('ambiguous_correction');
    expect(clarificationFor('صحح الرقم', ctx(), undefined)?.code).toBe('ambiguous_correction');
    expect(clarificationFor('What changed recently?', ctx(), undefined)?.code).toBe('ambiguous_period');
    expect(clarificationFor('Compare the sites', ctx(), undefined)?.code).toBe('ambiguous_comparison');
    expect(clarificationFor('Please fix the number', ctx(), 'report_definition')).toBeNull();
    expect(clarificationFor('What changed recently?', ctx({ period: { from: '2026-01-01', to: '2026-01-31' } }), undefined)).toBeNull();
    expect(clarificationFor('What is the state of this record?', ctx(), undefined)).toBeNull();
  });

  it('filters and period narrow the records read; a record with no date field is not silently dropped', () => {
    const records = [
      rec('task', 't1', [{ code: 'state', value: 'open' }, { code: 'planned_date', value: '2026-02-01' }]),
      rec('task', 't2', [{ code: 'state', value: 'done' }, { code: 'planned_date', value: '2026-02-01' }]),
      rec('company', 'c1', [{ code: 'state', value: 'open' }]),
    ];
    const out = applyContext(records, ctx({ filters: { state: 'open' }, period: { from: '2026-01-01', to: '2026-01-31' } }));
    expect(out.map((r) => r.id)).toEqual(['c1']);
  });
});
