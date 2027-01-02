import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_DEFAULTS, applyAskDraftPatch, applyDefinition, applyParameters, askDraftContextFilters, askVisibility,
  assertCited, citationsForRun, csvCell,
  customDefinitionSchema, dataChangeDecisionAllowed, dataChangeNeedsMakerChecker, dataChangeProblem, diffDefinitions,
  drillRows, exportAppendix, mobileMini, narrativeFromRun, nextCronRun, permissionMatrix, qcRun, queryPlan,
  resultDiff, validCron,
  type RunLike2,
} from '../src/reports/report-custom.rules';
/** Contract 0.15.11720: customized reports, citations, plan, QC, six permissions, Ask presence. */
const def = customDefinitionSchema.parse({
  report_key: 'issues_overview', title_en: 'Issues', title_ar: 'المشاكل', kind: 'live',
  columns: ['site_code', 'state', 'done'], filters: [{ column: 'state', op: 'neq', value: 'closed' }],
  group_by: 'state', aggregations: [{ column: 'done', fn: 'sum' }],
  format: { view: 'grouped', decimals: 1, conditional: true, currency: '' },
  sort: { column: 'done', dir: 'desc' }, limit: 10,
  period: { from: '2026-12-01', to: '2026-12-14' }, scope: { region_id: 2 },
});
const run: RunLike2 = {
  key: 'issues_overview', as_of: new Date().toISOString(), params: { group_by: 'state' },
  columns: [
    { code: 'site_code', label_en: 'Site', label_ar: 'الموقع', kind: 'text' },
    { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
    { code: 'done', label_en: 'Done', label_ar: 'منجز', kind: 'number' },
  ],
  rows: [
    { site_code: 'A', state: 'open', done: 3 },
    { site_code: 'B', state: 'open', done: 1 },
    { site_code: 'C', state: 'closed', done: 9 },
  ],
  truncated: false,
  groups: [{ key: 'open', label: 'open', count: 3, sums: { done: 13 } }],
  totals: { count: 3, sums: { done: 13 } },
  chart: { type: 'bar', series: [{ label: 'open', value: 3 }] },
};
describe('report custom rules (11720)', () => {
  it('plan matches the executed definition and is stable', () => {
    const plan = queryPlan(def, 3);
    expect(plan.filters).toEqual(def.filters);
    expect(plan.group_by).toBe('state');
    expect(plan.definition_version).toBe(3);
    expect(queryPlan(def, 3).plan_hash).toBe(plan.plan_hash);
    expect(queryPlan({ ...def, limit: 5 }, 3).plan_hash).not.toBe(plan.plan_hash);
  });
  it('table, chart and narrative come from one run; every number is cited', () => {
    const applied = applyDefinition(run, def);
    expect(applied.rows.map((r) => r.site_code)).toEqual(['A', 'B']);
    expect(applied.totals).toEqual({ count: 2, sums: { done: 4 }, aggregates: { sum_done: 4 } });
    expect(applied.chart.series).toEqual([{ label: 'open', value: 2 }]);
    const plan = { ...queryPlan(def, 1), executed: true };
    const citations = citationsForRun(applied, def, plan);
    expect(citations[0]).toMatchObject({ value: 2, source: 'issues_overview', formula: 'count(records)' });
    expect(citations.every((c) => c.as_of && c.query_id === plan.query_id && c.drill.report_key === 'issues_overview')).toBe(true);
    const narrative = narrativeFromRun(applied, citations, 'ar');
    expect(assertCited(narrative, citations)).toEqual({ ok: true, uncited: [] });
    expect(assertCited('العدد 42 بلا مصدر', citations).ok).toBe(false);
    expect(assertCited('العدد 2 [c99]', citations).ok).toBe(false);
    expect(exportAppendix(applied, citations, plan)).toContain('c1,2,,count,issues_overview,2');
  });
  it('Ask rounds edit ONE draft: round two changes a filter and table, chart, narrative move together', () => {
    const draft = { ...def, kind: 'draft' as const, columns: [] as string[], filters: [] as typeof def.filters };
    const round1 = applyAskDraftPatch(draft, {});
    const before = applyDefinition(run, round1);
    expect(before.rows).toHaveLength(3);
    const round2 = applyAskDraftPatch(round1, {
      columns: ['site_code', 'state', 'done'],
      filters: [{ column: 'state', op: 'eq', value: 'open' }] });
    // Same draft, patched in place by value: the earlier definition is untouched,
    // the kind stays draft (never published), and no twin filter stacks up.
    expect(round1.filters).toEqual([]);
    expect(round2.kind).toBe('draft');
    const round3 = applyAskDraftPatch(round2, { filters: [{ column: 'state', op: 'eq', value: 'closed' }] });
    expect(round3.filters).toEqual([{ column: 'state', op: 'eq', value: 'closed' }]);
    const after = applyDefinition(run, round2);
    expect(after.rows.map((r) => r.site_code)).toEqual(['A', 'B']);
    expect(after.columns.map((c) => c.code)).toEqual(['site_code', 'state', 'done']);
    expect(after.chart.series).toEqual([{ label: 'open', value: 2 }]);
    const plan = { ...queryPlan(round2, 2), executed: true };
    expect(plan.definition_version).toBe(2);
    expect(plan.filters).toEqual(round2.filters);
    const citations = citationsForRun(after, round2, plan);
    const narrative = narrativeFromRun(after, citations, 'en');
    expect(assertCited(narrative, citations)).toEqual({ ok: true, uncited: [] });
    expect(citations[0]).toMatchObject({ value: 2, definition_version: 2 });
    expect(askDraftContextFilters(round2)).toMatchObject({ state: 'open', group_by: 'state' });
    // Clearing the grouping is explicit; omitting it keeps the draft's grouping.
    expect(applyAskDraftPatch(round2, { group_by: null }).group_by).toBeUndefined();
    expect(applyAskDraftPatch(round2, {}).group_by).toBe('state');
  });
  it('QC blocks a reconciliation break and warns on truncation', () => {
    const applied = applyDefinition(run, def);
    expect(qcRun(applied, CUSTOM_DEFAULTS).ok).toBe(true);
    const qc = qcRun({ ...applied, totals: { count: 99, sums: { done: 4 } } }, CUSTOM_DEFAULTS);
    expect(qc.ok).toBe(false);
    expect(qc.issues.some((i) => i.severity === 'block')).toBe(true);
    expect(qcRun({ ...applied, truncated: true }, CUSTOM_DEFAULTS).issues.some((i) => i.code === 'truncated')).toBe(true);
  });
  it('six permissions are separate: one right grants no other (36 cases)', () => {
    const matrix = permissionMatrix();
    expect(matrix).toHaveLength(6);
    for (const row of matrix) expect(row.allowed).toEqual([row.held]);
    expect(matrix.find((r) => r.held === 'publish')!.allowed).not.toContain('approve_data');
    expect(matrix.find((r) => r.held === 'propose_data')!.allowed).not.toContain('approve_data');
  });
  it('Ask is visible, labelled and non-blocking only with permission and scope', () => {
    const ok = askVisibility({ cfg: CUSTOM_DEFAULTS, grants: ['view'], regions: [2], surface: 'report_center' });
    expect(ok).toMatchObject({ visible: true, non_blocking: true, placement: 'header+contextual', label_ar: 'اسأل Ask' });
    expect(askVisibility({ cfg: CUSTOM_DEFAULTS, grants: [], regions: [2], surface: 'table' }).visible).toBe(false);
    expect(askVisibility({ cfg: CUSTOM_DEFAULTS, grants: ['view'], regions: [], surface: 'table' }).reason).toBe('no_membership_scope');
    expect(askVisibility({ cfg: { ...CUSTOM_DEFAULTS, ask_visible: false }, grants: ['view'], regions: null, surface: 'report' }).visible).toBe(false);
    // Wide: fixed header entry, contextual panel, never floating. Mobile /
    // Connect: restricted bottom entry, bottom panel.
    expect(ok).toMatchObject({ entry: 'header', panel: 'contextual', contextual: true, size: 'standard', shortcut: 'ctrl+/' });
    const mobile = askVisibility({ cfg: CUSTOM_DEFAULTS, grants: ['view'], regions: [2], surface: 'connect', formFactor: 'mobile' });
    expect(mobile).toMatchObject({ visible: true, entry: 'bottom', panel: 'bottom', placement: 'bottom+bottom_panel' });
    expect(askVisibility({ cfg: { ...CUSTOM_DEFAULTS, ask_mobile_position: 'hidden' }, grants: ['view'], regions: [2], surface: 'mobile' }).reason).toBe('hidden_on_mobile');
    expect(askVisibility({ cfg: { ...CUSTOM_DEFAULTS, ask_contextual: false }, grants: ['view'], regions: [2], surface: 'table' }))
      .toMatchObject({ visible: true, contextual: false, placement: 'header' });
    expect(askVisibility({ cfg: { ...CUSTOM_DEFAULTS, ask_excluded_surfaces: ['table'] }, grants: ['view'], regions: [2], surface: 'table' }))
      .toMatchObject({ visible: false, reason: 'excluded_surface' });
    expect(askVisibility({ cfg: { ...CUSTOM_DEFAULTS, ask_position: 'navigation', ask_size: 'large', ask_shortcut: 'alt+k' }, grants: ['view'], regions: null, surface: 'report' }))
      .toMatchObject({ entry: 'navigation', size: 'large', shortcut: 'alt+k' });
  });
  it('data-change decisions follow the one state machine', () => {
    expect(dataChangeDecisionAllowed('proposed', 'reject')).toBe(true);
    expect(dataChangeDecisionAllowed('proposed', 'approve_execute')).toBe(true);
    expect(dataChangeDecisionAllowed('approved', 'approve_execute')).toBe(true);
    expect(dataChangeDecisionAllowed('executed', 'rollback')).toBe(true);
    for (const [status, decision] of [
      ['rejected', 'reject'], ['rejected', 'approve_execute'], ['executed', 'approve_execute'],
      ['executed', 'reject'], ['proposed', 'rollback'], ['rolled_back', 'rollback'],
    ] as const) expect(dataChangeDecisionAllowed(status, decision)).toBe(false);
  });
  it('definition diff, mobile mini and data-change guardrails', () => {
    expect(diffDefinitions(def, { ...def, limit: 5, kind: 'snapshot' }).map((d) => d.path).sort()).toEqual(['/kind', '/limit']);
    const mini = mobileMini(applyDefinition(run, def), { ...CUSTOM_DEFAULTS, mobile_mini_rows: 1, mobile_mini_columns: 2 });
    expect(mini.rows).toHaveLength(1); expect(mini.columns).toHaveLength(2);
    expect(mini.pinned_first_column).toBe('site_code');
    const input = { register_key: 'issues', record_id: 'x', field: 'state', before: 'open', after: 'closed', reason: 'done' };
    expect(dataChangeProblem(input, CUSTOM_DEFAULTS)).toBeNull();
    expect(dataChangeProblem({ ...input, field: 'delete' }, CUSTOM_DEFAULTS)).toContain('Deletion');
    expect(dataChangeProblem({ ...input, after: 'open' }, CUSTOM_DEFAULTS)).toContain('No change');
    const cfg = { ...CUSTOM_DEFAULTS, sensitive_fields: ['state'] };
    expect(dataChangeNeedsMakerChecker(input, cfg, 'u1', 'u1')).toBe(true);
    expect(dataChangeNeedsMakerChecker(input, cfg, 'u1', 'u2')).toBe(false);
  });
  it('aggregations are executed and cited; chart uses the first aggregation', () => {
    const avgDef = { ...def, aggregations: [{ column: 'done', fn: 'avg' as const }] };
    const applied = applyDefinition(run, avgDef);
    expect(applied.totals.aggregates).toEqual({ avg_done: 2 });
    expect(applied.groups[0]!.aggregates).toEqual({ avg_done: 2 });
    expect(applied.chart.series).toEqual([{ label: 'open', value: 2 }]);
    const citations = citationsForRun(applied, avgDef, { ...queryPlan(avgDef, 1), executed: true });
    expect(citations.find((c) => c.metric === 'avg_done' && c.drill.group_key === null))
      .toMatchObject({ value: 2, formula: 'avg(done)', timezone: 'Africa/Tripoli' });
    expect(citations.find((c) => c.metric === 'avg_done' && c.drill.group_key === 'open')!.value).toBe(2);
  });
  it('drill rows reconcile with the cited group; result diff shows count and sum deltas', () => {
    const applied = applyDefinition(run, def);
    const d = drillRows(applied, def, 'open');
    expect(d.count).toBe(2); expect(d.sums).toEqual({ done: 4 });
    const other = applyDefinition(run, { ...def, filters: [] });
    expect(resultDiff(applied, other)).toMatchObject({ before_count: 2, after_count: 3, delta_count: 1 });
    expect(resultDiff(applied, other).sum_delta).toContainEqual(
      { column: 'done', before: 4, after: 13, delta: 9 });
  });
  it('template parameters narrow only; plan carries timezone, joins and cost', () => {
    const narrowed = applyParameters(def, { region_id: 3, from: '2026-12-05', limit: 99999, evil: 'x' });
    expect(narrowed.scope.region_id).toBe(3);
    expect(narrowed.period.from).toBe('2026-12-05');
    expect(narrowed.limit).toBe(10); // parameters narrow only (def limit 10), never a numeric cap
    const plan = queryPlan(def, 2);
    expect(plan).toMatchObject({ timezone: 'Africa/Tripoli', joins: [], executed: false, actual_rows: null });
    expect(plan.cost.max_rows).toBe(def.limit);
  });
  it('cron next slot is real and timezone-aware; csv cells cannot inject formulas', () => {
    expect(validCron('0 8 * * *')).toBe(true);
    expect(validCron('not cron')).toBe(false);
    // 08:00 Africa/Tripoli (UTC+2) is 06:00Z.
    expect(nextCronRun('0 8 * * *', 'Africa/Tripoli', new Date('2026-12-14T00:00:00Z')))
      .toBe('2026-12-14T06:00:00.000Z');
    expect(nextCronRun('99 8 * * *', 'Africa/Tripoli', new Date('2026-12-14T00:00:00Z'))).toBeNull();
    expect(csvCell('=2+2')).toBe('"\'=2+2"');
    expect(csvCell('a"b')).toBe('"a""b"');
  });
  it('migration and mirror are byte-identical and carry the six actions', () => {
    const a = readFileSync('prisma/migrations/11723_report_custom/migration.sql', 'utf8');
    const b = readFileSync('../../db/sql/11723_report_custom.sql', 'utf8');
    expect(a).toBe(b);
    for (const v of ['draft', 'edit_definition', 'publish', 'propose_data', 'approve_data']) expect(a).toContain(`'${v}'`);
    expect(a).toContain('FORCE ROW LEVEL SECURITY');
    expect(a).toContain("approval_kind = 'data_change'");
  });
});
