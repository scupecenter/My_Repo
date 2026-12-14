import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_DEFAULTS, applyDefinition, askVisibility, assertCited, citationsForRun,
  customDefinitionSchema, dataChangeNeedsMakerChecker, dataChangeProblem, diffDefinitions,
  exportAppendix, mobileMini, narrativeFromRun, permissionMatrix, qcRun, queryPlan,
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
    expect(applied.totals).toEqual({ count: 2, sums: { done: 4 } });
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
  it('migration and mirror are byte-identical and carry the six actions', () => {
    const a = readFileSync('prisma/migrations/11723_report_custom/migration.sql', 'utf8');
    const b = readFileSync('../../db/sql/11723_report_custom.sql', 'utf8');
    expect(a).toBe(b);
    for (const v of ['draft', 'edit_definition', 'publish', 'propose_data', 'approve_data']) expect(a).toContain(`'${v}'`);
    expect(a).toContain('FORCE ROW LEVEL SECURITY');
    expect(a).toContain("approval_kind = 'data_change'");
  });
});
