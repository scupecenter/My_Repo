import { describe, expect, it } from 'vitest';
import {
  PMO_AI_SECTOR_SETTINGS, budgetVariance, clauseContradictions, clauseExtractionErrors,
  compareBids, compareClauseVersions, contractorScorecard, obligationAlertsDue,
  procurementAnomalies, resourceConflicts, riskEarlyWarning, rootCauseHypotheses,
  scheduleConstraintBreaches, threeWayMatch, whatIfDelay, type ExtractedClause,
} from '../src/pmo-features/pmo-ai-sector.rules';

const clause = (over: Partial<ExtractedClause>): ExtractedClause => ({
  key: 'penalty_cap', kind: 'penalty', value: '10%', amount: 1000, date: null,
  confidence: 0.95, citation: { document_id: 'doc-1', page: 4, paragraph: '7.2' },
  status: 'proposed', ...over,
});

describe('PMO AI sector rules (AI-06/09/10)', () => {
  it('is off by default and never auto-approves money', () => {
    expect(PMO_AI_SECTOR_SETTINGS.enabled).toBe(false);
    expect(PMO_AI_SECTOR_SETTINGS.finance.allow_auto_financial_approval).toBe(false);
    expect(PMO_AI_SECTOR_SETTINGS.finance.allow_auto_payment).toBe(false);
    expect(PMO_AI_SECTOR_SETTINGS.finance.allow_auto_award).toBe(false);
    expect(PMO_AI_SECTOR_SETTINGS.scheduling.allow_silent_plan_change).toBe(false);
  });

  it('AI-06: extraction needs citation, confidence and typed fields', () => {
    expect(clauseExtractionErrors(clause({}))).toEqual([]);
    expect(clauseExtractionErrors(clause({ citation: null }))).toContain('citation_required');
    expect(clauseExtractionErrors(clause({ confidence: 0.5 }))).toContain('confidence_below_threshold');
    expect(clauseExtractionErrors(clause({ amount: null }))).toContain('amount_required');
    expect(clauseExtractionErrors(clause({ kind: 'date', amount: null, date: null })))
      .toContain('date_required');
  });

  it('AI-06: version diff and contradictions are deterministic', () => {
    const before = [clause({}), clause({ key: 'end_date', kind: 'date', amount: null, date: '2027-01-01', value: '2027-01-01' })];
    const after = [clause({ amount: 2000, value: '20%' }), clause({ key: 'renewal', kind: 'renewal', amount: null, value: 'auto' })];
    expect(compareClauseVersions(before, after)).toEqual({
      added: ['renewal'], removed: ['end_date'],
      changed: [{ key: 'penalty_cap', fields: ['value', 'amount'] }],
    });
    expect(clauseContradictions([
      clause({ key: 'start_date', kind: 'date', amount: null, date: '2027-06-01', value: 'x' }),
      clause({ key: 'end_date', kind: 'date', amount: null, date: '2027-01-01', value: 'y' }),
      clause({ key: 'total', kind: 'value', amount: 500, value: '500' }),
      clause({ amount: 900 }),
    ]).map((x) => x.code)).toEqual(['end_before_start', 'penalty_exceeds_value']);
  });

  it('AI-06: obligation alerts only after human approval', () => {
    const due = clause({ key: 'expiry', kind: 'date', amount: null, date: '2026-12-20', value: 'expiry' });
    expect(obligationAlertsDue([due], '2026-12-14T00:00:00Z')).toEqual([]);
    expect(obligationAlertsDue([{ ...due, status: 'approved' }], '2026-12-14T00:00:00Z'))
      .toEqual([{ key: 'expiry', date: '2026-12-20', days_left: 6 }]);
  });

  it('AI-09: constraints, what-if without mutation, resource conflicts', () => {
    const tasks = [
      { id: 'a', start_day: 0, duration_days: 3, resource_id: 'crew', required_skill: 'rf' },
      { id: 'b', start_day: 2, duration_days: 2, resource_id: 'crew', required_skill: 'civil' },
    ];
    const deps = [{ from: 'a', to: 'b' }];
    expect(scheduleConstraintBreaches(tasks, deps).map((x) => x.code)).toEqual(['dependency_breach']);
    expect(scheduleConstraintBreaches(
      [{ id: 'a', start_day: 0, duration_days: 3 }, { id: 'b', start_day: 3, duration_days: 2 }], deps,
    )).toEqual([]);
    const before = JSON.stringify(tasks);
    expect(whatIfDelay(tasks, deps, 'a', 2))
      .toEqual({ baseline_days: 5, scenario_days: 7, delta_days: 2, mutated: false });
    expect(JSON.stringify(tasks)).toBe(before);
    expect(resourceConflicts(tasks, [{ id: 'crew', capacity: 1, skills: ['rf'] }]))
      .toEqual([
        { code: 'overload', resource_id: 'crew' },
        { code: 'skill_gap', resource_id: 'crew', task_id: 'b' },
      ]);
  });

  it('AI-09: no cited signal means no invented risk; causes stay hypotheses', () => {
    expect(riskEarlyWarning([]).level).toBe('none');
    expect(riskEarlyWarning([{ code: 'slip', record_id: '', weight: 5 }]).level).toBe('none');
    const w = riskEarlyWarning([
      { code: 'slip', record_id: 't-1', weight: 2 },
      { code: 'qc', record_id: 'q-1', weight: 2 },
    ]);
    expect(w.level).toBe('warning');
    expect(w.cited_signals).toEqual(['qc', 'slip']);
    expect(w.probability_range).not.toBeNull();
    expect(rootCauseHypotheses([
      { code: 'material', evidence_record_ids: ['r1', 'r2'] },
      { code: 'weather', evidence_record_ids: [] },
    ])).toEqual([{ code: 'material', evidence_count: 2, kind: 'hypothesis' }]);
  });

  it('AI-10: variance, three-way match, anomalies, bids, scorecard', () => {
    expect(budgetVariance(1000, 1250)).toEqual({ variance: 250, variance_pct: 25, over_budget: true });
    const doc = { id: 'd1', amount: 100, quantity: 2 };
    expect(threeWayMatch(doc, doc, doc))
      .toEqual({ matched: true, differences: [], auto_approved: false, auto_paid: false });
    expect(threeWayMatch(doc, doc, { ...doc, amount: 130 }).differences)
      .toEqual(['invoice_amount_differs']);
    expect(threeWayMatch(doc, null, doc).differences).toEqual(['receipt_missing']);
    const anomalies = procurementAnomalies([
      { id: 'i1', supplier_id: 's1', number: 'INV-1', amount: 400, date: '2026-12-01' },
      { id: 'i2', supplier_id: 's1', number: 'inv-1', amount: 400, date: '2026-12-02' },
      { id: 'i3', supplier_id: 's2', number: 'INV-9', amount: 400, date: '2026-12-03' },
    ], { price_outlier_pct: 25, split_order_window_days: 7, approval_threshold: 700 });
    expect(anomalies.map((x) => x.code)).toContain('duplicate_invoice');
    expect(anomalies.map((x) => x.code)).toContain('possible_split_order');
    const bids = compareBids([
      { bidder_id: 'cheap', price: 100, quality_score: 60, delivery_days: 30 },
      { bidder_id: 'best', price: 110, quality_score: 100, delivery_days: 10 },
    ]);
    expect(bids[0]!.bidder_id).toBe('best');
    expect(bids.every((b) => b.auto_awarded === false)).toBe(true);
    expect(contractorScorecard({
      contractor_id: 'c1', metric_definition_version: 'v3', qc_pass: 9, qc_total: 10,
      on_time: 4, milestones: 5, documents_complete: 3, documents_required: 4,
      record_ids: ['r1'],
    })).toMatchObject({ quality_pct: 90, on_time_pct: 80, documents_pct: 75, hidden_ranking: false });
  });
});
