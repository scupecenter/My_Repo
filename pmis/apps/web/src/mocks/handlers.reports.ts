// MSW handlers of the Report Center (contract 0.15.10810): the library, a run and saved designs. The mock registers have no report data of their own, so a run answers the
// shape the real API gives over a small fixed sample (the grouping, totals and chart are computed the same way the server does).
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { AdvancedSettings, PackRun, ReportCompare, ReportCustomSettings, ReportDesign, ReportDesignInput, ReportLibrary, ReportPack, ReportRun } from '@/api/reports';
import { guard, problem } from './handlers';

const B = API_BASE;
const ITEMS: ReportLibrary['items'] = [
  { key: 'site_portfolio', group: 'projects', title_en: 'Site portfolio (projects and sites)', title_ar: 'محفظة المواقع (المشاريع والمواقع)', group_by: 'state', default_view: 'grouped' },
  { key: 'procurement_status', group: 'procurement', title_en: 'Procurement status', title_ar: 'حالة المشتريات', group_by: 'state', default_view: 'grouped' },
  { key: 'issues_overview', group: 'quality', title_en: 'Issues overview', title_ar: 'نظرة عامة على المشاكل', group_by: 'state', default_view: 'chart' },
  { key: 'equipment_status', group: 'equipment', title_en: 'Tools and equipment', title_ar: 'الأدوات والمعدات', group_by: 'state', default_view: 'grouped' },
];
const GROUPS: ReportLibrary['groups'] = [
  { key: 'projects', label_en: 'Projects', label_ar: 'المشاريع' },
  { key: 'procurement', label_en: 'Procurement', label_ar: 'المشتريات' },
  { key: 'quality', label_en: 'Quality and issues', label_ar: 'الجودة والمشاكل' },
  { key: 'equipment', label_en: 'Tools and equipment', label_ar: 'الأدوات والمعدات' },
];
const SAMPLE = [['entry', 'T-101', 1], ['approved', 'T-102', 1], ['approved', 'T-103', 2], ['in_review', 'T-104', 2]] as const;
let DESIGNS: ReportDesign[] = [];
interface CatalogueEntry { key: string; register: string; group: string; title_en: string; title_ar: string; group_by: string; default_view: string; enabled: boolean; sort_order: number; version?: number }
let CATALOGUE: CatalogueEntry[] = [];
let ADVANCED: AdvancedSettings = { calculated_enabled: false, max_calculated_fields: 20, compare_enabled: true, compare_max_rows: 5000, packs_enabled: false, max_packs_per_owner: 30, max_pack_sections: 20, layout_consistency_enabled: true, performance_enabled: true, performance_retention_days: 180, slow_run_ms: 3000, unused_days: 90, cache_enabled: false, cache_ttl_seconds: 300, cache_max_rows: 5000, query_budget_ms: 10000, quality_enabled: true, quality_null_ratio_pct: 50, quality_anomaly_pct: 200, quality_stale_minutes: 1440, consistency_block_publish: true, version: 1, can_edit: true };
let PACKS: ReportPack[] = [];
let CUSTOM: ReportCustomSettings = { custom_enabled: true, ask_visible: true, ask_contextual: true, ask_position: 'auto', ask_size: 'standard', ask_shortcut: 'ctrl+/', ask_excluded_surfaces: [], ask_mobile_position: 'bottom', max_versions: 50, max_definitions_per_owner: 100, max_rows: 5000, require_maker_checker: true, bulk_threshold: 10, data_change_enabled: false, share_enabled: true, schedule_enabled: true, export_appendix: true, snapshot_retention_days: 365, mobile_mini_rows: 20, mobile_mini_columns: 4, citation_required: true, qc_block_publish: true, sensitive_fields: [], drill_enabled: true, data_change_expiry_hours: 72, version: 1, can_edit: true };
let BOARD_PACK = { enabled: false, max_sections: 12, require_decisions_section: true, require_exceptions_section: true, version: 1, can_edit: true };

export const reportsHandlers = [
  http.get(`${B}/reports/ready`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ groups: GROUPS, items: ITEMS } satisfies ReportLibrary); }),
  http.post(`${B}/reports/ready/:key/run`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const def = ITEMS.find((i) => i.key === params.key);
    if (!def) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch(() => ({}))) as { region_id?: number; group_by?: ReportRun['params']['group_by']; join?: { source: string } };
    const by = (b.group_by ?? def.group_by) as ReportRun['params']['group_by'];
    const rows = SAMPLE.filter((s) => b.region_id === undefined || s[2] === b.region_id).map((s) => ({ site_code: s[1], region: s[2], state: s[0], created_at: '2026-11-20T08:00:00.000Z', record_type: null, id: s[1], r_state: 'open' }));
    const groups = new Map<string, number>();
    for (const r of rows) groups.set(String(r[by as 'state' | 'region' | 'site_code'] ?? ''), (groups.get(String(r[by as 'state' | 'region' | 'site_code'] ?? '')) ?? 0) + 1);
    const list = [...groups].map(([key, count]) => ({ key, label: key || '-', count, sums: {} }));
    const out: ReportRun = {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: new Date().toISOString(), freshness: 'live',
      params: { region_id: b.region_id ?? null, from: null, to: null, company_id: null, group_by: by },
      columns: [
        { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' }, { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
        { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' }, { code: 'created_at', label_en: 'Created', label_ar: 'تاريخ الإنشاء', kind: 'date' },
        ...(b.join ? [{ code: 'r_state', label_en: 'Joined: State', label_ar: 'المرتبط: الحالة', kind: 'text' as const }] : []),
      ],
      rows, truncated: false, groups: list, totals: { count: rows.length, sums: {} }, chart: { type: 'bar', series: list.map((x) => ({ label: x.label, value: x.count })) },
      layout: { hash: 'mock0001', view: 'table', columns: ['site_code', 'region', 'state', 'created_at'], orientation: 'landscape', paper: 'A4', show_totals: true, show_as_of: true, repeat_header: true, calculated: [], direction: 'ltr', numerals: 'western' },
      consistency: { screen: 'mock0001', print: 'mock0001', pdf: 'mock0001', xlsx: 'mock0001', csv: 'mock0001', export: 'mock0001', schedule: 'mock0001' },
      quality: { score: 100, alerts: [], row_count: rows.length, baseline_rows: null, null_columns: [], empty: rows.length === 0, stale: false },
    };
    return HttpResponse.json(out);
  }),
  http.get(`${B}/reports/catalogue`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: CATALOGUE }); }),
  http.put(`${B}/reports/catalogue`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as CatalogueEntry & { reason?: string };
    if (!b.key?.trim() || !b.reason?.trim()) return problem(422, 'validation_failed', 'A key and a reason are required.');
    const prior = CATALOGUE.find((e) => e.key === b.key);
    const item: CatalogueEntry = { key: b.key, register: b.register ?? '', group: b.group ?? 'projects', title_en: b.title_en ?? '', title_ar: b.title_ar ?? '', group_by: b.group_by ?? 'state', default_view: b.default_view ?? 'table', enabled: b.enabled ?? false, sort_order: b.sort_order ?? 100, version: (prior?.version ?? 0) + 1 };
    CATALOGUE = [...CATALOGUE.filter((e) => e.key !== item.key), item];
    return HttpResponse.json(item);
  }),
  http.delete(`${B}/reports/catalogue/:key`, ({ params }) => {
    const g = guard(); if (g) return g;
    CATALOGUE = CATALOGUE.filter((e) => e.key !== params.key);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/reports/designs`, ({ request }) => {
    const g = guard(); if (g) return g;
    const k = new URL(request.url).searchParams.get('report_key');
    return HttpResponse.json({ items: DESIGNS.filter((d) => !k || d.report_key === k) });
  }),
  http.put(`${B}/reports/designs`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as ReportDesignInput;
    if (!ITEMS.some((i) => i.key === b.report_key) && !CATALOGUE.some((e) => e.key === b.report_key && e.enabled)) return problem(404, 'not_found', 'Not found');
    if (!b.name?.trim()) return problem(422, 'validation_failed', 'A name is required.');
    const item: ReportDesign = { id: b.id ?? `00000000-0000-4000-8000-${String(DESIGNS.length + 301).padStart(12, '0')}`, report_key: b.report_key, name: b.name.trim(), options: b.options ?? {}, shared: b.shared ?? false, mine: true, owner_name: 'Me', updated_at: new Date().toISOString() };
    DESIGNS = b.id ? DESIGNS.map((x) => (x.id === b.id ? item : x)) : [...DESIGNS, item];
    return HttpResponse.json(item);
  }),
  http.delete(`${B}/reports/designs/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!DESIGNS.some((d) => d.id === params.id)) return problem(404, 'not_found', 'Not found');
    DESIGNS = DESIGNS.filter((d) => d.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/reports/advanced/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ADVANCED); }),
  http.put(`${B}/reports/advanced/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as Partial<AdvancedSettings> & { reason?: string };
    if (!b.reason?.trim()) return problem(422, 'validation_failed', 'A reason is required.');
    ADVANCED = { ...ADVANCED, ...b, version: ADVANCED.version + 1, can_edit: true };
    return HttpResponse.json(ADVANCED);
  }),
  http.post(`${B}/reports/ready/:key/compare`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!ITEMS.some((i) => i.key === params.key)) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({ key: String(params.key), added: [], removed: [], changed: [], unchanged: SAMPLE.length, totals_delta: { count: 0, sums: {} }, groups_delta: [], truncated: false, diff_truncated: false } satisfies ReportCompare);
  }),
  http.get(`${B}/reports/packs`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: PACKS }); }),
  http.put(`${B}/reports/packs`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!ADVANCED.packs_enabled) return problem(422, 'validation_failed', 'Custom packs are off.');
    const b = (await request.json().catch(() => ({}))) as Partial<ReportPack>;
    if (!b.name?.trim() || !b.sections?.length) return problem(422, 'validation_failed', 'A name and sections are required.');
    const item: ReportPack = { id: b.id ?? `00000000-0000-4000-8000-${String(PACKS.length + 401).padStart(12, '0')}`, name: b.name.trim(), name_ar: b.name_ar ?? null, sections: b.sections, shared: b.shared ?? false, mine: true, owner_name: 'Me' };
    PACKS = b.id ? PACKS.map((x) => (x.id === b.id ? item : x)) : [...PACKS, item];
    return HttpResponse.json(item);
  }),
  http.delete(`${B}/reports/packs/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!PACKS.some((x) => x.id === params.id)) return problem(404, 'not_found', 'Not found');
    PACKS = PACKS.filter((x) => x.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/reports/packs/:id/run`, ({ params }) => {
    const g = guard(); if (g) return g;
    const pack = PACKS.find((x) => x.id === params.id);
    if (!pack) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({
      id: pack.id, name: pack.name, name_ar: pack.name_ar, as_of: new Date().toISOString(), complete: true, missing_required: [],
      sections: pack.sections.map((sec) => ({ key: sec.key, title_en: sec.title_en, title_ar: sec.title_ar, report_key: sec.report_key, present: true, required: sec.required, narrative: sec.narrative })),
      schedule_payload: { pack_id: pack.id, sections: pack.sections.map((sec) => ({ key: sec.key, layout_hash: 'mock0001' })) },
    } satisfies PackRun);
  }),
  http.get(`${B}/reports/performance`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ days: 30, items: [] }); }),
  http.get(`${B}/reports/quality`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ days: 30, items: [] }); }),
  http.post(`${B}/reports/cache/invalidate`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ removed: 0 }); }),
  http.post(`${B}/reports/ready/:key/consistency-check`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ key: String(params.key), ok: true, problem: null, formats: ['screen', 'print', 'pdf', 'xlsx', 'csv', 'schedule'].map((format) => ({ format, hash: 'mock0001' })) });
  }),
  http.get(`${B}/reports/board-pack/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json(BOARD_PACK); }),
  http.put(`${B}/reports/board-pack/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as Partial<typeof BOARD_PACK> & { reason?: string };
    if (!b.reason?.trim()) return problem(422, 'validation_failed', 'A reason is required.');
    BOARD_PACK = { ...BOARD_PACK, ...b, version: BOARD_PACK.version + 1, can_edit: true };
    return HttpResponse.json(BOARD_PACK);
  }),
  http.get(`${B}/reports/custom/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json(CUSTOM); }),
  http.put(`${B}/reports/custom/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as Partial<ReportCustomSettings> & { reason?: string };
    if (!b.reason?.trim() || b.citation_required !== true) return problem(422, 'validation_failed', 'A reason is required and citation stays required.');
    const { reason: _reason, ...rest } = b; void _reason;
    CUSTOM = { ...CUSTOM, ...rest, citation_required: true, version: CUSTOM.version + 1, can_edit: true };
    return HttpResponse.json(CUSTOM);
  }),
  http.get(`${B}/reports/ask-presence`, ({ request }) => { const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const mobile = ['mobile', 'connect', 'field'].includes(q.get('form_factor') ?? '');
    return HttpResponse.json({ visible: true, reason: 'visible_on_report_center',
      placement: mobile ? 'bottom+bottom_panel' : 'header+contextual', panel: mobile ? 'bottom' : 'contextual',
      entry: mobile ? 'bottom' : 'header', contextual: true, size: 'standard', shortcut: 'ctrl+/',
      non_blocking: true, label_en: 'Ask', label_ar: 'اسأل Ask', surface: q.get('surface') ?? 'report_center', permissions: ['view', 'draft'] }); }),
  http.post(`${B}/reports/custom/preview`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as { definition?: { report_key?: string } };
    const key = b.definition?.report_key ?? 'site_portfolio'; const asOf = new Date().toISOString();
    const run = { key, title_en: key, title_ar: key, as_of: asOf, freshness: 'live', params: { region_id: null, from: null, to: null, company_id: null, group_by: 'state' },
      columns: [{ code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' }, { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' }],
      rows: [{ site_code: 'T-101', state: 'approved' }], truncated: false,
      groups: [{ key: 'approved', label: 'approved', count: 1, sums: {} }], totals: { count: 1, sums: {} },
      chart: { type: 'bar', series: [{ label: 'approved', value: 1 }] } };
    return HttpResponse.json({ plan: { query_id: 'q_mock', plan_hash: 'mock', intent: `Read ${key}`, executed: true, group_by: 'state', limit: 500 },
      run, narrative: 'إجمالي السجلات 1 [c1] كما في لحظة الاستشهاد.',
      citations: [{ id: 'c1', value: 1, unit: '', metric: 'count', label_en: 'Total records', label_ar: 'إجمالي السجلات', source: key, as_of: asOf, record_count: 1, formula: 'count(records)', definition_version: null, query_id: 'q_mock', drill: { report_key: key, group_key: null, column: 'count' } }],
      qc: { ok: true, issues: [] },
      mobile: { columns: run.columns, rows: run.rows, pinned_first_column: 'site_code', total_rows: 1, truncated: false },
      export_appendix: '# Citations appendix\n' });
  }),
  http.post(`${B}/reports/custom/ask-draft`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as {
      definition?: Record<string, unknown>; draft_id?: string; expected_version?: number;
      patch?: { columns?: string[]; filters?: { column: string; op: string; value: string }[] } };
    // One draft by reference+version: round two patches the same definition.
    const base = (b.definition ?? { report_key: 'site_portfolio', title_en: 'Ask report draft',
      title_ar: 'مسودة تقرير Ask', kind: 'draft', columns: [], filters: [], group_by: 'state' }) as
      { report_key: string; columns: string[]; filters: { column: string; op: string; value: string }[] };
    const filters = [...(base.filters ?? [])];
    for (const f of b.patch?.filters ?? []) {
      const at = filters.findIndex((x) => x.column === f.column && x.op === f.op);
      if (at >= 0) filters[at] = f; else filters.push(f);
    }
    const definition = { ...base, kind: 'draft', filters,
      columns: b.patch?.columns ?? base.columns ?? [] };
    const version = (b.expected_version ?? 0) + 1;
    const all = [{ site_code: 'T-101', state: 'approved' }, { site_code: 'T-102', state: 'open' },
      { site_code: 'T-103', state: 'approved' }];
    const rows = all.filter((r) => filters.every((f) =>
      f.op === 'neq' ? String(r[f.column as keyof typeof r]) !== f.value
        : String(r[f.column as keyof typeof r]) === f.value));
    const cols = [{ code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
      { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' }]
      .filter((c) => !definition.columns.length || definition.columns.includes(c.code));
    const groups = [...new Set(rows.map((r) => r.state))].map((s) =>
      ({ key: s, label: s, count: rows.filter((r) => r.state === s).length, sums: {} }));
    const asOf = new Date().toISOString(); const key = definition.report_key;
    const run = { key, title_en: key, title_ar: key, as_of: asOf, freshness: 'live',
      params: { region_id: null, from: null, to: null, company_id: null, group_by: 'state' },
      columns: cols, rows, truncated: false, groups, totals: { count: rows.length, sums: {} },
      chart: { type: 'bar', series: groups.map((x) => ({ label: x.label, value: x.count })) } };
    return HttpResponse.json({ definition, published: false, ask: { enabled: false, engine: 'off' },
      draft: { id: b.draft_id ?? '00000000-0000-4000-8000-000000000401', version,
        name: 'Ask report draft', kind: 'draft', shared: false, definition },
      plan: { query_id: 'q_mock', plan_hash: 'mock', intent: `Read ${key}`, executed: true,
        group_by: 'state', limit: 500, definition_version: version },
      run, chart: run.chart, narrative: `إجمالي السجلات ${rows.length} [c1] كما في لحظة الاستشهاد.`,
      citations: [{ id: 'c1', value: rows.length, unit: '', metric: 'count', label_en: 'Total records',
        label_ar: 'إجمالي السجلات', source: key, as_of: asOf, record_count: rows.length,
        formula: 'count(records)', definition_version: version, query_id: 'q_mock',
        drill: { report_key: key, group_key: null, column: 'count' } }],
      qc: { ok: true, issues: [] },
      mobile: { columns: cols, rows, pinned_first_column: 'site_code', total_rows: rows.length, truncated: false },
      export_appendix: '# Citations appendix\n' });
  }),
  http.post(`${B}/reports/custom/plan`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as { definition?: Record<string, unknown> };
    return HttpResponse.json({ definition: b.definition ?? {}, executed: false,
      plan: { query_id: 'q_mock', plan_hash: 'mock', intent: 'Read report', executed: false,
        group_by: 'state', limit: 500, timezone: 'Africa/Tripoli', grain: 'one row per state' } });
  }),
  http.post(`${B}/reports/custom/drill`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as { group_key?: string | null };
    return HttpResponse.json({ group_key: b.group_key ?? null, count: 1,
      rows: [{ site_code: 'T-101', state: 'approved' }], sums: {}, reconciles: true,
      citation: { id: 'c1', value: 1, metric: 'count', drill: { report_key: 'site_portfolio', group_key: b.group_key ?? null, column: 'count' } } });
  }),

  http.get(`${B}/reports/pmi/settings`, () => { const g = guard(); if (g) return g;
    return HttpResponse.json({ enabled: false, templates_enabled: [], checkpoint_cadence: 'stage_gate',
      exception_requires_decision: true, sustainability_requires_factor_ref: true,
      dedupe_window_hours: 24, notify_channels: ['in_app'], ask_context_enabled: false,
      mobile_enabled: false, initiation_requires_quorum: true, benefit_deviation_threshold_pct: 10,
      acceptance_requires_signoff: true, sustainability_requires_business_case: true,
      declaration_min_rate_pct: 100, supplier_min_coverage_pct: 100,
      version: 1, can_edit: true, templates: [] }); }),
  http.put(`${B}/reports/pmi/settings`, async ({ request }) => { const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return HttpResponse.json({ ...b, version: 2, can_edit: true, templates: [] }); }),
  http.post(`${B}/reports/pmi/assemble`, async ({ request }) => { const g = guard(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as { template_key?: string; business_case_ref?: string };
    const sus = b.template_key === 'sustainability';
    return HttpResponse.json({ template_key: b.template_key ?? '', complete: false, duplicate: false,
      dedupe_key: 'mock', missing_required: [], problems: sus && !b.business_case_ref ? ['business_case_ref_required'] : [],
      sections: [], lineage: [], metrics: [],
      sustainability_summary: sus ? { source_ref: `pmo_business_case:${b.business_case_ref ?? ''}`,
        declaration_rate: 1, declarations_overdue: 0, conflicts_undeclared: 0, conflicts_escalated: 0,
        supplier_coverage: 1, escalation_required: false, auditable: true, declarations_total: 1,
        declarations_complete: 1, supplier_total: 1, supplier_assessed: 1, code_version: 'v3',
        by_category: { environmental: 1 } } : null }); }),
];
