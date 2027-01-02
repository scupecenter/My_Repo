import { createHash } from 'node:crypto';
import { z } from 'zod';
import { calculatedFieldsSchema, reportLayoutSchema } from './report-advanced.rules';
/**
 * Customized Reports + citations + query plan (contract 0.15.11720, AI-03/AI-04).
 * Pure deterministic rules: numbers come only from a run the caller already
 * read under their own grants; the narrative is built from the same run and
 * every number in it carries a citation. A number without a citation is
 * blocked, never displayed. No model computes a figure here.
 */
const REPORT_PERMISSIONS = ['read','draft','edit_definition','publish','propose_data','approve_data'] as const;
export type ReportPermission = (typeof REPORT_PERMISSIONS)[number];
export const REPORT_PERMISSION_ACTIONS: Record<ReportPermission, string> = {
  read: 'view', draft: 'draft', edit_definition: 'edit_definition',
  publish: 'publish', propose_data: 'propose_data', approve_data: 'approve_data',
};
function canReport(grants: readonly string[], need: ReportPermission): boolean {
  return grants.includes(REPORT_PERMISSION_ACTIONS[need]);
}
export function permissionMatrix(): { held: ReportPermission; allowed: ReportPermission[] }[] {
  return REPORT_PERMISSIONS.map((held) => ({ held, allowed: REPORT_PERMISSIONS.filter((need) => canReport([REPORT_PERMISSION_ACTIONS[held]], need)) }));
}
export const customDefinitionSchema = z.object({
  report_key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  title_en: z.string().trim().min(1).max(120), title_ar: z.string().trim().max(120).default(''),
  kind: z.enum(['draft','template','live','snapshot']).default('draft'),
  columns: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,59}$/)).default([]),
  filters: z.array(z.object({ column: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
    op: z.enum(['eq','neq','contains','gte','lte','in']),
    value: z.union([z.string().max(200), z.number(), z.array(z.string().max(200))]) }).strict()).default([]),
  group_by: z.enum(['state','region','record_type','site_code']).optional(),
  aggregations: z.array(z.object({ column: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
    fn: z.enum(['sum','count','avg','min','max']) }).strict()).default([]),
  calculated_fields: calculatedFieldsSchema.optional(),
  format: z.object({ view: z.enum(['table','cards','grouped','chart']).default('table'),
    decimals: z.number().int().min(0).max(6).default(2), conditional: z.boolean().default(false),
    currency: z.string().max(8).default('') }).strict().default({ view:'table', decimals:2, conditional:false, currency:'' }),
  sort: z.object({ column: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/), dir: z.enum(['asc','desc']).default('asc') }).strict().optional(),
  limit: z.number().int().min(0).default(0), // 0 = no limit; a positive limit is the owner's display top-N, totals stay full
  period: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict().default({}),
  scope: z.object({ region_id: z.number().int().min(1).max(99).optional(),
    company_id: z.string().uuid().optional() }).strict().default({}),
  layout: reportLayoutSchema.optional(),
  parameters: z.record(z.string().max(60), z.union([z.string().max(200), z.number(), z.boolean()])).default({}),
}).strict();
export type CustomDefinition = z.infer<typeof customDefinitionSchema>;
type AskPosition = 'auto' | 'header' | 'navigation';
type AskSize = 'compact' | 'standard' | 'large';
type AskMobilePosition = 'bottom' | 'navigation' | 'hidden';
export interface CustomSettings {
  custom_enabled: boolean; ask_visible: boolean; ask_contextual: boolean;
  /** Ask presence settings: where the fixed entry sits on a wide screen, its
   *  size, its keyboard shortcut, the surfaces it never appears on, and how
   *  it is restricted on mobile / Connect / field surfaces. */
  ask_position: AskPosition; ask_size: AskSize; ask_shortcut: string;
  ask_excluded_surfaces: string[]; ask_mobile_position: AskMobilePosition;
  max_versions: number; max_definitions_per_owner: number; max_rows: number;
  require_maker_checker: boolean; bulk_threshold: number; data_change_enabled: boolean;
  share_enabled: boolean; schedule_enabled: boolean; export_appendix: boolean;
  snapshot_retention_days: number; mobile_mini_rows: number; mobile_mini_columns: number;
  citation_required: boolean; qc_block_publish: boolean; sensitive_fields: string[];
  drill_enabled: boolean; data_change_expiry_hours: number;
}
export const CUSTOM_DEFAULTS: CustomSettings = {
  custom_enabled: true, ask_visible: true, ask_contextual: true,
  ask_position: 'auto', ask_size: 'standard', ask_shortcut: 'ctrl+/',
  ask_excluded_surfaces: [], ask_mobile_position: 'bottom', max_versions: 50,
  max_definitions_per_owner: 100, max_rows: 0, require_maker_checker: true, bulk_threshold: 10, // max_rows 0 = no limit
  data_change_enabled: false, share_enabled: true, schedule_enabled: true, export_appendix: true,
  snapshot_retention_days: 365, mobile_mini_rows: 20, mobile_mini_columns: 4,
  citation_required: true, qc_block_publish: true, sensitive_fields: [],
  drill_enabled: true, data_change_expiry_hours: 72,
};
export interface RunLike2 {
  key: string; title_en?: string; title_ar?: string; as_of: string; freshness?: string;
  params: Record<string, unknown>;
  columns: { code: string; label_en: string; label_ar: string; kind: string }[];
  rows: Record<string, unknown>[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number>;
    aggregates?: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number>; aggregates?: Record<string, number> };
  chart: { type: string; series: { label: string; value: number; citation_id?: string }[] };
}
export interface QueryPlan {
  query_id: string; report_key: string; intent: string; source: string; columns: string[];
  filters: CustomDefinition['filters']; group_by: string | null;
  aggregations: CustomDefinition['aggregations']; sort: CustomDefinition['sort'] | null;
  limit: number; period: CustomDefinition['period']; scope: CustomDefinition['scope'];
  grain: string; estimated_rows: number | null; actual_rows: number | null;
  definition_version: number | null; timezone: string; joins: string[];
  cost: { max_rows: number; heavy: boolean };
  plan_hash: string; executed: boolean;
}
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
export function queryPlan(def: CustomDefinition, version: number | null = null, estimatedRows: number | null = null): QueryPlan {
  const core = { report_key: def.report_key, columns: def.columns, filters: def.filters,
    group_by: def.group_by ?? null, aggregations: def.aggregations, sort: def.sort ?? null,
    limit: def.limit, period: def.period, scope: def.scope,
    calculated: (def.calculated_fields ?? []).map((f) => f.code) };
  const planHash = hash(core);
  return { query_id: `q_${planHash}`, report_key: def.report_key,
    intent: `Read ${def.report_key}${def.group_by ? ` grouped by ${def.group_by}` : ''} with ${def.filters.length} filter(s), limit ${def.limit}`,
    source: def.report_key, columns: def.columns, filters: def.filters, group_by: def.group_by ?? null,
    aggregations: def.aggregations, sort: def.sort ?? null, limit: def.limit, period: def.period,
    scope: def.scope, grain: def.group_by ? `one row per ${def.group_by}` : 'one row per record',
    estimated_rows: estimatedRows, actual_rows: null, definition_version: version,
    timezone: 'Africa/Tripoli', joins: [],
    cost: { max_rows: def.limit, heavy: def.limit > 1000 || def.filters.length > 10 },
    plan_hash: planHash, executed: false };
}
function matchFilter(row: Record<string, unknown>, f: CustomDefinition['filters'][number]): boolean {
  const v = row[f.column];
  switch (f.op) {
    case 'eq': return String(v ?? '') === String(f.value);
    case 'neq': return String(v ?? '') !== String(f.value);
    case 'contains': return String(v ?? '').toLowerCase().includes(String(f.value).toLowerCase());
    case 'gte': return Number(v) >= Number(f.value);
    case 'lte': return Number(v) <= Number(f.value);
    case 'in': return Array.isArray(f.value) && f.value.map(String).includes(String(v ?? ''));
    default: return true;
  }
}
function aggregateValue(rows: Record<string, unknown>[], column: string,
  fn: CustomDefinition['aggregations'][number]['fn']): number {
  if (fn === 'count') return rows.length;
  const vals = rows.map((r) => Number(r[column])).filter((v) => Number.isFinite(v));
  if (!vals.length) return 0;
  if (fn === 'sum') return vals.reduce((s, v) => s + v, 0);
  if (fn === 'avg') return vals.reduce((s, v) => s + v, 0) / vals.length;
  if (fn === 'min') return Math.min(...vals);
  return Math.max(...vals);
}
const aggregateKey = (a: CustomDefinition['aggregations'][number]) => `${a.fn}_${a.column}`;
/** Template parameters narrow a saved definition at use time; unknown keys are ignored, never widened. */
export function applyParameters(def: CustomDefinition,
  params: Record<string, string | number | boolean> = {}): CustomDefinition {
  const out: CustomDefinition = { ...def, period: { ...def.period }, scope: { ...def.scope } };
  if (typeof params.region_id === 'number') out.scope.region_id = params.region_id;
  if (typeof params.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.from)) out.period.from = params.from;
  if (typeof params.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.to)) out.period.to = params.to;
  if (typeof params.limit === 'number') {
    const asked = Math.max(0, Math.trunc(params.limit));
    out.limit = def.limit > 0 && asked > 0 ? Math.min(def.limit, asked) : asked || def.limit; // narrow only, no numeric cap
  }
  return out;
}
/** One Ask round edits the same draft definition: columns replace, a filter
 * replaces the same column+op (a second round changing a filter value never
 * stacks a contradictory twin), grouping replaces or clears. The result is
 * always kind 'draft' — an Ask round never publishes and never writes source
 * data. Pure: the previous definition object is left untouched. */
export interface AskDraftPatch {
  columns?: string[]; filters?: CustomDefinition['filters'];
  group_by?: CustomDefinition['group_by'] | null; title_en?: string; title_ar?: string;
}
export function applyAskDraftPatch(def: CustomDefinition, patch: AskDraftPatch = {}): CustomDefinition {
  const filters = [...def.filters];
  for (const next of patch.filters ?? []) {
    const at = filters.findIndex((x) => x.column === next.column && x.op === next.op);
    if (at >= 0) filters[at] = next; else filters.push(next);
  }
  const group = patch.group_by === null ? undefined : (patch.group_by ?? def.group_by);
  const { group_by: _dropped, ...rest } = def; void _dropped;
  return { ...rest, kind: 'draft',
    title_en: patch.title_en?.trim() || def.title_en,
    title_ar: patch.title_ar?.trim() || def.title_ar,
    columns: patch.columns ? [...new Set(patch.columns)] : [...def.columns],
    filters, ...(group ? { group_by: group } : {}) };
}
/** The draft's filters as the shared Ask context envelope (grants nothing;
 * the Ask service re-checks scope itself). */
export function askDraftContextFilters(def: CustomDefinition): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const x of def.filters) out[x.column] = Array.isArray(x.value) ? x.value.join(',') : x.value;
  if (def.group_by) out.group_by = def.group_by;
  return out;
}
export function applyDefinition<T extends RunLike2>(run: T, def: CustomDefinition): T {
  let rows = run.rows.filter((r) => def.filters.every((f) => matchFilter(r, f)));
  if (def.sort) { const { column, dir } = def.sort;
    rows = [...rows].sort((a, b) => { const x = a[column]; const y = b[column];
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''));
      return dir === 'desc' ? -c : c; }); }
  const truncated = run.truncated || (def.limit > 0 && rows.length > def.limit);
  const full = rows; // totals, sums, groups and aggregates cover every
  // filtered row; def.limit (when positive) cuts only the displayed rows.
  rows = def.limit > 0 ? rows.slice(0, def.limit) : rows;
  const columns = def.columns.length
    ? def.columns.map((c) => run.columns.find((x) => x.code === c)).filter(Boolean) as T['columns'] : run.columns;
  const numeric = columns.filter((c) => c.kind === 'number').map((c) => c.code);
  const sums: Record<string, number> = {};
  for (const code of numeric) sums[code] = full.reduce((s, r) => s + (Number(r[code]) || 0), 0);
  const groupsMap = new Map<string, { key: string; label: string; count: number;
    sums: Record<string, number>; aggregates: Record<string, number>; rows: Record<string, unknown>[] }>();
  if (def.group_by) for (const r of full) { const k = String(r[def.group_by] ?? '');
    const g = groupsMap.get(k) ?? { key: k, label: k || '-', count: 0, sums: {}, aggregates: {}, rows: [] };
    g.count += 1; g.rows.push(r);
    for (const code of numeric) g.sums[code] = (g.sums[code] ?? 0) + (Number(r[code]) || 0);
    groupsMap.set(k, g); }
  const aggregates: Record<string, number> = {};
  for (const a of def.aggregations) aggregates[aggregateKey(a)] = aggregateValue(full, a.column, a.fn);
  const groups = def.group_by
    ? [...groupsMap.values()].map(({ rows: groupRows, ...g }) => ({ ...g,
        aggregates: Object.fromEntries(def.aggregations.map((a) =>
          [aggregateKey(a), aggregateValue(groupRows, a.column, a.fn)])) }))
    : run.groups;
  return { ...run, rows, columns, truncated, groups,
    totals: { count: full.length, sums, aggregates },
    chart: { type: 'bar', series: groups.map((g) => ({ label: g.label, value: g.count })) } };
}
export interface Citation {
  id: string; value: number; unit: string; metric: string; label_en: string; label_ar: string;
  source: string; filters: unknown; period: unknown; scope: unknown; as_of: string;
  record_count: number; formula: string | null; definition_version: number | null;
  query_id: string; timezone: string;
  drill: { report_key: string; group_key: string | null; column: string };
}
export function citationsForRun(run: RunLike2, def: CustomDefinition, plan: QueryPlan): Citation[] {
  const out: Citation[] = []; let n = 0;
  const push = (value: number, metric: string, labelEn: string, labelAr: string, groupKey: string | null, formula: string | null, count: number) => {
    n += 1; out.push({ id: `c${n}`, value, unit: def.format.currency, metric, label_en: labelEn, label_ar: labelAr,
      source: def.report_key, filters: def.filters, period: def.period, scope: def.scope, as_of: run.as_of,
      record_count: count, formula, definition_version: plan.definition_version, query_id: plan.query_id,
      timezone: plan.timezone,
      drill: { report_key: def.report_key, group_key: groupKey, column: metric } }); };
  push(run.totals.count, 'count', 'Total records', 'إجمالي السجلات', null, 'count(records)', run.totals.count);
  for (const c of run.columns.filter((x) => x.kind === 'number'))
    if (c.code in run.totals.sums) push(run.totals.sums[c.code]!, c.code, c.label_en, c.label_ar, null, `sum(${c.code})`, run.totals.count);
  for (const a of def.aggregations) {
    const col = run.columns.find((c) => c.code === a.column);
    push(run.totals.aggregates?.[aggregateKey(a)] ?? aggregateValue(run.rows, a.column, a.fn),
      aggregateKey(a), `${a.fn} ${col?.label_en ?? a.column}`, `${a.fn} ${col?.label_ar ?? a.column}`,
      null, `${a.fn}(${a.column})`, run.totals.count);
  }
  for (const g of run.groups) { push(g.count, 'count', `Group ${g.label}`, `مجموعة ${g.label}`, g.key, 'count(records in group)', g.count);
    for (const [code, v] of Object.entries(g.sums)) { const col = run.columns.find((c) => c.code === code);
      push(v, code, col?.label_en ?? code, col?.label_ar ?? code, g.key, `sum(${code} in group)`, g.count); }
    for (const a of def.aggregations) {
      const col = run.columns.find((c) => c.code === a.column);
      push(g.aggregates?.[aggregateKey(a)] ?? 0, aggregateKey(a),
        `${a.fn} ${col?.label_en ?? a.column}`, `${a.fn} ${col?.label_ar ?? a.column}`,
        g.key, `${a.fn}(${a.column} in group)`, g.count);
    } }
  return out;
}
const NUMBER_RE = /-?\d[\d,]*(?:\.\d+)?/g;
function uncitedNumbers(text: string, citations: Citation[]): string[] {
  const ids = new Set(citations.map((c) => c.id)); const bad: string[] = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    if (text[m.index - 1] === 'c' && text[m.index - 2] === '[') continue;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 12);
    const marker = after.match(/^\s*\[(c\d+)\]/);
    if (!marker || !ids.has(marker[1]!)) bad.push(m[0]);
  }
  return bad;
}
export function assertCited(text: string, citations: Citation[]): { ok: boolean; uncited: string[] } {
  const uncited = uncitedNumbers(text, citations); return { ok: uncited.length === 0, uncited };
}
export function narrativeFromRun(run: RunLike2, citations: Citation[], lang: 'ar' | 'en'): string {
  const total = citations[0]; const lines: string[] = [];
  if (total) lines.push(lang === 'ar' ? `إجمالي السجلات ${total.value} [${total.id}] كما في لحظة الاستشهاد.`
    : `Total records ${total.value} [${total.id}] as of the citation instant.`);
  const top = [...run.groups].sort((a, b) => b.count - a.count)[0];
  if (top) { const c = citations.find((x) => x.metric === 'count' && x.drill.group_key === top.key);
    if (c) lines.push(lang === 'ar' ? `أكبر مجموعة هي ${top.label} بعدد ${c.value} [${c.id}].`
      : `The largest group is ${top.label} with ${c.value} [${c.id}].`); }
  if (run.truncated) lines.push(lang === 'ar' ? 'النتائج مقتطعة عند الحد المعروض.' : 'Results are truncated at the shown limit.');
  return lines.join(' ');
}
export interface QcIssue { code: string; severity: 'block' | 'warn' | 'note'; detail: string }
export function qcRun(run: RunLike2, cfg: CustomSettings, now = Date.now()): { ok: boolean; issues: QcIssue[] } {
  void cfg; const issues: QcIssue[] = [];
  const groupTotal = run.groups.reduce((s, g) => s + g.count, 0);
  if (run.groups.length && groupTotal !== run.totals.count)
    issues.push({ code: 'reconciliation', severity: 'block', detail: `Groups sum to ${groupTotal}, total is ${run.totals.count}.` });
  for (const c of run.columns.filter((x) => x.kind === 'number')) {
    const gSum = run.groups.reduce((s, g) => s + (g.sums[c.code] ?? 0), 0); const t = run.totals.sums[c.code];
    if (run.groups.length && t !== undefined && Math.abs(gSum - t) > 0.001)
      issues.push({ code: 'reconciliation', severity: 'block', detail: `${c.code}: groups ${gSum} != total ${t}.` }); }
  const ageMin = (now - Date.parse(run.as_of)) / 60000;
  if (Number.isFinite(ageMin) && ageMin > 1440) issues.push({ code: 'stale', severity: 'warn', detail: `Data as of ${run.as_of}.` });
  if (run.truncated) issues.push({ code: 'truncated', severity: 'warn', detail: 'Row limit reached; figures cover shown rows only.' });
  if (run.rows.length === 0) issues.push({ code: 'empty', severity: 'note', detail: 'No records in scope.' });
  for (const c of run.columns)
    if (run.rows.length && run.rows.every((r) => r[c.code] === null || r[c.code] === undefined || r[c.code] === ''))
      issues.push({ code: 'null_column', severity: 'warn', detail: `${c.code} is empty in every row.` });
  return { ok: !issues.some((i) => i.severity === 'block'), issues };
}
export function diffDefinitions(a: CustomDefinition, b: CustomDefinition): { path: string; before: unknown; after: unknown }[] {
  const out: { path: string; before: unknown; after: unknown }[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = (a as Record<string, unknown>)[k]; const y = (b as Record<string, unknown>)[k];
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ path: `/${k}`, before: x ?? null, after: y ?? null }); }
  return out;
}
export function exportAppendix(run: RunLike2, citations: Citation[], plan: QueryPlan): string {
  return [`# Citations appendix`, `# report: ${run.key}`, `# as_of: ${run.as_of}`,
    `# query_id: ${plan.query_id}`, `# plan_hash: ${plan.plan_hash}`,
    `# filters: ${JSON.stringify(plan.filters)}`, `# period: ${JSON.stringify(plan.period)}`,
    `# scope: ${JSON.stringify(plan.scope)}`,
    'id,value,unit,metric,source,record_count,formula,definition_version,drill_group',
    ...citations.map((c) => [c.id, c.value, c.unit, c.metric, c.source, c.record_count,
      `"${(c.formula ?? '').replace(/"/g, '""')}"`, c.definition_version ?? '', c.drill.group_key ?? ''].join(','))].join('\n') + '\n';
}
export function mobileMini(run: RunLike2, cfg: CustomSettings) {
  // Top-N preview only: totals beside it and the full run in the same
  // response (run.rows / run.columns) is the complete list.
  return { columns: run.columns.slice(0, cfg.mobile_mini_columns), rows: run.rows.slice(0, cfg.mobile_mini_rows),
    pinned_first_column: run.columns[0]?.code ?? null, total_rows: run.totals.count,
    total_columns: run.columns.length,
    columns_truncated: run.columns.length > cfg.mobile_mini_columns,
    full_list: 'run',
    truncated: run.rows.length > cfg.mobile_mini_rows || run.truncated };
}
/** Rows composing one cited total/group, from the same run the caller read. */
export function drillRows(run: RunLike2, def: CustomDefinition, groupKey: string | null) {
  const rows = def.group_by && groupKey !== null
    ? run.rows.filter((r) => String(r[def.group_by!] ?? '') === groupKey) : run.rows;
  const sums: Record<string, number> = {};
  for (const c of run.columns.filter((x) => x.kind === 'number'))
    sums[c.code] = rows.reduce((s, r) => s + (Number(r[c.code]) || 0), 0);
  const aggregates = Object.fromEntries(def.aggregations.map((a) =>
    [aggregateKey(a), aggregateValue(rows, a.column, a.fn)]));
  return { rows, count: rows.length, sums, aggregates, truncated: run.truncated };
}
/** Result diff between two runs of two definition versions (same caller scope). */
export function resultDiff(a: RunLike2, b: RunLike2) {
  const groupDelta = [...new Set([...a.groups.map((g) => g.key), ...b.groups.map((g) => g.key)])]
    .map((key) => { const ga = a.groups.find((g) => g.key === key);
      const gb = b.groups.find((g) => g.key === key);
      return { key, before_count: ga?.count ?? 0, after_count: gb?.count ?? 0,
        delta_count: (gb?.count ?? 0) - (ga?.count ?? 0) }; });
  const sumDelta = [...new Set([...Object.keys(a.totals.sums), ...Object.keys(b.totals.sums)])]
    .map((column) => ({ column, before: a.totals.sums[column] ?? 0,
      after: b.totals.sums[column] ?? 0,
      delta: (b.totals.sums[column] ?? 0) - (a.totals.sums[column] ?? 0) }));
  return { before_count: a.totals.count, after_count: b.totals.count,
    delta_count: b.totals.count - a.totals.count, group_delta: groupDelta, sum_delta: sumDelta };
}
/** CSV cell with spreadsheet formula-injection guard (SEC): a leading =, +, -, @ or tab/CR is quoted away. */
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
function cronField(field: string, value: number, min: number, max: number): boolean {
  return field.split(',').some((part) => {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (!Number.isInteger(step) || step < 1) return false;
    let lo = min; let hi = max;
    if (range !== '*') {
      const m = range!.match(/^(\d+)(?:-(\d+))?$/);
      if (!m) return false;
      lo = Number(m[1]); hi = m[2] === undefined ? lo : Number(m[2]);
    }
    return value >= lo && value <= hi && (value - lo) % step === 0;
  });
}
export function validCron(cron: string): boolean {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return false;
  const bounds: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  return f.every((field, i) => cronField(field, bounds[i]![0], bounds[i]![0], bounds[i]![1])
    || field.split(',').every((p) => /^\*(\/\d+)?$/.test(p) || /^\d+(-\d+)?(\/\d+)?$/.test(p)));
}
/** Next slot of a 5-field cron in an IANA timezone; null when invalid or none within a year. */
export function nextCronRun(cron: string, timezone = 'Africa/Tripoli', from = new Date()): string | null {
  if (!validCron(cron)) return null;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23',
      minute: 'numeric', hour: 'numeric', day: 'numeric', month: 'numeric', weekday: 'short' });
  } catch { return null; }
  const f = cron.trim().split(/\s+/);
  const days: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const start = new Date(from); start.setUTCSeconds(0, 0);
  for (let i = 1; i <= 366 * 24 * 60; i += 1) {
    const t = new Date(start.getTime() + i * 60000);
    const parts = Object.fromEntries(fmt.formatToParts(t).map((p) => [p.type, p.value]));
    const dow = days[parts.weekday!] ?? 0;
    if (cronField(f[0]!, Number(parts.minute), 0, 59)
      && cronField(f[1]!, Number(parts.hour) % 24, 0, 23)
      && cronField(f[2]!, Number(parts.day), 1, 31)
      && cronField(f[3]!, Number(parts.month), 1, 12)
      && (cronField(f[4]!, dow, 0, 7) || (dow === 0 && cronField(f[4]!, 7, 0, 7)))) return t.toISOString();
  }
  return null;
}
export interface AskVisibility {
  visible: boolean; reason: string; placement: string; panel: string;
  entry: string; contextual: boolean; size: AskSize; shortcut: string;
  non_blocking: boolean; label_en: string; label_ar: string;
}
/**
 * Ask presence acceptance: clearly visible in every suitable place, decided
 * by the role permission and the membership scope. On a wide screen the
 * entry is fixed in the header (never floating over tables, forms or maps)
 * with a contextual action and a contextual panel; on mobile, Connect and
 * field surfaces the entry is restricted to the navigation or a bottom
 * entry and the panel opens from the bottom. Show/hide, position, size,
 * shortcut and excluded surfaces are admin settings.
 */
export function askVisibility(input: {
  cfg: CustomSettings; grants: readonly string[]; regions: number[] | null;
  surface: string; formFactor?: string;
}): AskVisibility {
  const cfg = { ...CUSTOM_DEFAULTS, ...input.cfg };
  const surface = input.surface || 'report_center';
  const mobile = ['mobile', 'connect', 'field'].includes(input.formFactor ?? '')
    || /^(mobile|connect|field)(_|$)/.test(surface);
  const contextual = cfg.ask_contextual;
  const wideEntry = cfg.ask_position === 'navigation' ? 'navigation' : 'header';
  const base: AskVisibility = mobile
    ? { visible: false, reason: '', entry: cfg.ask_mobile_position === 'navigation' ? 'navigation' : 'bottom',
        placement: cfg.ask_mobile_position === 'navigation' ? 'navigation+bottom_panel' : 'bottom+bottom_panel',
        panel: 'bottom', contextual, size: cfg.ask_size, shortcut: cfg.ask_shortcut,
        non_blocking: true, label_en: 'Ask', label_ar: 'اسأل Ask' }
    : { visible: false, reason: '', entry: wideEntry,
        placement: contextual ? `${wideEntry}+contextual` : wideEntry,
        panel: 'contextual', contextual, size: cfg.ask_size, shortcut: cfg.ask_shortcut,
        non_blocking: true, label_en: 'Ask', label_ar: 'اسأل Ask' };
  if (!cfg.ask_visible) return { ...base, reason: 'disabled_in_settings' };
  if ((cfg.ask_excluded_surfaces ?? []).includes(surface))
    return { ...base, reason: 'excluded_surface' };
  if (mobile && cfg.ask_mobile_position === 'hidden')
    return { ...base, reason: 'hidden_on_mobile' };
  if (!canReport(input.grants, 'read')) return { ...base, reason: 'no_reports_read_permission' };
  if (input.regions !== null && input.regions.length === 0) return { ...base, reason: 'no_membership_scope' };
  return { ...base, visible: true, reason: `visible_on_${surface}` };
}
export interface DataChangeInput { register_key: string; record_id: string; field: string; before: unknown; after: unknown; reason: string; bulk_count?: number }
export function dataChangeProblem(input: DataChangeInput, cfg: CustomSettings): string | null {
  void cfg;
  if (!input.field || /^(delete|remove|void|purge)$/i.test(input.field)) return 'Deletion through AI is not allowed.';
  if (JSON.stringify(input.before) === JSON.stringify(input.after)) return 'No change: before equals after.';
  if (input.reason.trim().length < 3) return 'A written reason is required.';
  return null;
}
export function dataChangeNeedsMakerChecker(input: DataChangeInput, cfg: CustomSettings, proposerId: string, approverId: string): boolean {
  if (!cfg.require_maker_checker) return false;
  return (cfg.sensitive_fields.includes(input.field) || (input.bulk_count ?? 1) > cfg.bulk_threshold) && proposerId === approverId;
}

export type DataChangeDecision = 'approve_execute' | 'reject' | 'rollback';
/**
 * The one state machine of a data-change proposal: only a proposed change
 * can be rejected or approved-and-executed (an approved-but-not-executed
 * change may resume execution, where the before-value check stops a double
 * apply), and only an executed change can be rolled back, through a new
 * compensating proposal that itself needs approval. The database door
 * enforces the same transitions.
 */
export function dataChangeDecisionAllowed(status: string, decision: DataChangeDecision): boolean {
  if (decision === 'reject') return status === 'proposed';
  if (decision === 'approve_execute') return status === 'proposed' || status === 'approved';
  return status === 'executed';
}

/**
 * PLC-126..PLC-140: PLC surfaces, retention, permissions, offline and reports.
 * Pure rules consumed by Report Center / surfaces; definition stays separate
 * from result and every surface is off by default. A surface shows stage/gate/
 * WBS context only to a caller already authorised for that scope, and report
 * rows never mix PLC versions (PLC-139).
 */

export interface PlcSurfaceDef { key: string; item: string; context: string[]; permission: string }
export const PLC_SURFACES: PlcSurfaceDef[] = [
  { key: 'plc_settings', item: 'PLC-126', context: ['templates', 'stages', 'gates', 'wbs', 'sequence', 'workflow', 'matrices', 'tolerances', 'numbering', 'retention'], permission: 'plc.settings.read' },
  { key: 'creation', item: 'PLC-127', context: ['template', 'preview', 'copy', 'my_drafts', 'review_queue'], permission: 'plc.draft.read' },
  { key: 'project_stage', item: 'PLC-128', context: ['timeline', 'next_gate', 'critical_path', 'milestones', 'tasks'], permission: 'plc.project.read' },
  { key: 'dashboard_pmo', item: 'PLC-129', context: ['health', 'stage', 'late_gates', 'late_milestones', 'deviation', 'risks', 'qc', 'resources'], permission: 'plc.portfolio.read' },
  { key: 'report_center', item: 'PLC-130', context: ['definition', 'schedule', 'snapshot', 'export', 'lineage'], permission: 'plc.report.read' },
  { key: 'connect_mobile_field', item: 'PLC-131', context: ['threads', 'tasks', 'checks', 'forms', 'photos', 'gps', 'signature', 'offline_maps', 'sync_state'], permission: 'plc.field.read' },
  { key: 'domain_context', item: 'PLC-132', context: ['stage', 'gate', 'wbs'], permission: 'plc.project.read' },
];
export function plcSurfaceVisible(def: PlcSurfaceDef, cfg: { enabled?: boolean }, permissions: string[]): boolean {
  return cfg.enabled === true && permissions.includes(def.permission);
}

/** PLC-133: retention per artefact, read-only archive, legal hold blocks
 *  destruction, destruction needs approval + certificate. */
export function plcRetentionDecision(a: { kind: 'template' | 'version' | 'decision' | 'evidence' | 'audit'; age_days: number; retention_days: number; legal_hold?: boolean; destruction_approved?: boolean }):
  { action: 'keep' | 'archive_read_only' | 'destroy_with_certificate' | 'blocked_legal_hold'; certificate_required: boolean } {
  if (a.legal_hold) return { action: 'blocked_legal_hold', certificate_required: false };
  if (a.age_days < a.retention_days) return { action: 'keep', certificate_required: false };
  if (a.destruction_approved) return { action: 'destroy_with_certificate', certificate_required: true };
  return { action: 'archive_read_only', certificate_required: false };
}

/** PLC-134: separate permission per action and scope, checked server-side. */
type PlcScope = 'system' | 'organisation' | 'portfolio' | 'project_type' | 'project' | 'stage' | 'package' | 'record';
function plcPermission(action: string, scope: PlcScope): string { return `plc.${scope}.${action}`; }
/** PLC-135: project membership never grants gate approval; an external user
 *  sees only what was published to them; share links are temporary/revocable. */
export function plcGateApprovalAllowed(p: { member: boolean; permissions: string[] }): boolean {
  return p.permissions.includes(plcPermission('gate_approve', 'project'));
}
export function plcShareLinkUsable(l: { expires_at: string; revoked?: boolean; scope: string }, now: Date, scope: string): boolean {
  return !l.revoked && l.scope === scope && Date.parse(l.expires_at) > now.getTime();
}

/** PLC-136/137: mobile is a full surface online; offline holds drafts and
 *  evidence only — never approval — encrypted per user/device with expiry;
 *  location only with permission; reconnect re-validates version/permission. */
const PLC_OFFLINE_ALLOWED = ['draft', 'evidence'] as const;
export function plcOfflineProblems(e: { kind: string; encrypted: boolean; user_id: string; device_id: string; expires_at: string; fingerprint: string; location?: unknown; location_permission?: boolean }, now: Date): string[] {
  const out: string[] = [];
  if (!(PLC_OFFLINE_ALLOWED as readonly string[]).includes(e.kind)) out.push('offline_kind_forbidden');
  if (!e.encrypted || !e.user_id || !e.device_id || !e.fingerprint) out.push('encryption_binding_required');
  if (Date.parse(e.expires_at) <= now.getTime()) out.push('offline_expired');
  if (e.location != null && e.location_permission !== true) out.push('location_permission_required');
  return out;
}
/** PLC-138: local conflict shows a Diff; sync is idempotent, partially
 *  resumable, per-item state visible; one failure never marks the rest done. */
export function plcSyncPlan(items: { id: string; idempotency_key: string; state: 'pending' | 'done' | 'failed' | 'conflict' }[]):
  { send: string[]; show_diff: string[]; states: Record<string, string> } {
  const seen = new Set<string>(); const send: string[] = []; const show_diff: string[] = [];
  const states: Record<string, string> = {};
  for (const i of items) {
    states[i.id] = i.state;
    if (i.state === 'conflict') show_diff.push(i.id);
    if ((i.state === 'pending' || i.state === 'failed') && !seen.has(i.idempotency_key)) { seen.add(i.idempotency_key); send.push(i.id); }
  }
  return { send, show_diff, states };
}

/** PLC-139: stage/gate/milestone/progress/deviation/condition/exception/gap
 *  indicators; a portfolio report never mixes PLC versions in one row set. */
export function plcReportVersionProblems(rows: { plc_version_id: string }[]): string[] {
  return new Set(rows.map((r) => r.plc_version_id)).size > 1 ? ['plc_versions_mixed'] : [];
}

/** PLC-140: search/export/API/webhook under permission + sensitivity; the
 *  event catalogue carries no sensitive payload by default. */
export const PLC_EVENTS = ['created', 'submitted', 'approved', 'activated', 'stage_transition', 'gate_decision', 'milestone_verified', 'version_changed', 'permission_revoked'] as const;
export function plcExportAllowed(p: { permissions: string[]; sensitive: boolean }): boolean {
  return p.permissions.includes('plc.report.export') && (!p.sensitive || p.permissions.includes('plc.report.export_sensitive'));
}
export function plcWebhookPayload(event: (typeof PLC_EVENTS)[number], ids: { project_id: string; plc_version_id: string }): Record<string, string> {
  return { event, project_id: ids.project_id, plc_version_id: ids.plc_version_id };
}

/**
 * AI/Ask group A (2026-12-14): AI-03.17 report-vs-data clarification and
 * AI-04.04 QC quarantine. Pure deterministic rules, OFF by default.
 * An ambiguous "fix the number" never edits data or definition before the
 * clarifying question; a quarantined record never enters an official
 * report until a human decision releases or corrects it.
 */
export const REPORT_QC_DEFAULTS = {
  correction_clarification: { enabled: false },
  qc_quarantine: { enabled: false },
} as const;

export type CorrectionTarget = 'report_definition' | 'source_data' | 'needs_clarification';
const DATA_HINTS = [/source data|actual record|in the database|البيانات المصدر|السجل الفعلي|في قاعدة البيانات/i];
const REPORT_HINTS = [/formula|column|format|display|chart|الصيغة|العمود|التنسيق|العرض|الرسم/i];
const AMBIGUOUS = [/fix (the )?(number|value|figure)|correct (the )?(number|value)|صحّح الرقم|صحح الرقم|عدّل الرقم|عدل الرقم/i];
export function classifyCorrectionRequest(text: string): { target: CorrectionTarget; question_ar: string; question_en: string; may_edit_data: boolean; may_edit_definition: boolean } {
  const q = {
    question_ar: 'هل تقصد تصحيح العرض/الصيغة في التقرير أم تصحيح البيانات المصدر؟',
    question_en: 'Do you mean fixing the report display/formula, or correcting the source data?',
  };
  if (DATA_HINTS.some((re) => re.test(text))) return { target: 'source_data', ...q, may_edit_data: false, may_edit_definition: false };
  if (REPORT_HINTS.some((re) => re.test(text))) return { target: 'report_definition', ...q, may_edit_data: false, may_edit_definition: true };
  if (AMBIGUOUS.some((re) => re.test(text))) return { target: 'needs_clarification', ...q, may_edit_data: false, may_edit_definition: false };
  return { target: 'needs_clarification', ...q, may_edit_data: false, may_edit_definition: false };
}
/** Even an explicit source-data correction only becomes a proposal: execution
 * still requires the diff/approval/audit path, never a direct edit. */
export function correctionRoute(text: string): { route: 'clarify' | 'edit_definition' | 'propose_data_change'; direct_data_edit: false } {
  const c = classifyCorrectionRequest(text);
  return { route: c.target === 'needs_clarification' ? 'clarify' : c.target === 'report_definition' ? 'edit_definition' : 'propose_data_change', direct_data_edit: false };
}

/** AI-04.04 quarantine. */
export type QuarantineState = 'quarantined' | 'released' | 'corrected' | 'rejected';
export interface QuarantineItem {
  record_id: string; reason: string; owner: string; state: QuarantineState;
  quarantined_at: string; sla_hours: number; decided_by?: string; decision_note?: string;
}
export function entersOfficialReport(item: QuarantineItem | null): boolean {
  return item === null || item.state === 'released' || item.state === 'corrected';
}
export function quarantineQueue(items: readonly QuarantineItem[], nowIso: string): { item: QuarantineItem; overdue: boolean; escalate: boolean }[] {
  return items.filter((i) => i.state === 'quarantined').map((item) => {
    const ageH = (Date.parse(nowIso) - Date.parse(item.quarantined_at)) / 3600000;
    return { item, overdue: ageH > item.sla_hours, escalate: ageH > item.sla_hours * 2 };
  }).sort((a, b) => Number(b.overdue) - Number(a.overdue));
}
export function decideQuarantine(item: QuarantineItem, decision: Exclude<QuarantineState, 'quarantined'>, decidedBy: string, note: string): { ok: boolean; reason: string; item: QuarantineItem } {
  if (item.state !== 'quarantined') return { ok: false, reason: 'already_decided', item };
  if (!decidedBy) return { ok: false, reason: 'human_decider_required', item };
  if (!note.trim()) return { ok: false, reason: 'decision_note_required', item };
  return { ok: true, reason: 'ok', item: { ...item, state: decision, decided_by: decidedBy, decision_note: note } };
}
export function officialReportRows<T extends { record_id: string }>(rows: readonly T[], quarantine: readonly QuarantineItem[]): { included: T[]; excluded_ids: string[] } {
  const byId = new Map(quarantine.map((q) => [q.record_id, q]));
  const included: T[] = []; const excluded_ids: string[] = [];
  for (const row of rows) {
    if (entersOfficialReport(byId.get(row.record_id) ?? null)) included.push(row);
    else excluded_ids.push(row.record_id);
  }
  return { included, excluded_ids };
}
