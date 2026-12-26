import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { DelayParty, DelayPeriod, ManualItem, ManualPlanPoint, PipelineVariant } from '@/api/dashboard';
import { tripoliToday } from '@/lib/today';
import { guard, problem } from './handlers';
import { flowConfig, customWidgetItems } from './handlers.settings';
import { buildDashboard, CENTRAL_ITEMS } from './dashboardData';
import { db, viewer, type Db } from './db';
import { MAP_MILESTONES, mapItem, SITE_COUNT, STREAMS as SITE_STREAMS } from './sites';

const B = API_BASE;

const SITE_HEALTH = [
  { site_id: '00000000-0000-4000-8000-0000000000a1', site_code: 'TRP-014', site_name: 'Souq al-Juma', region_id: 1, health: 'red', score: 58.4, band: 'red', tasks: 52, docs: 60, snags: 55, delay: 70 },
  { site_id: '00000000-0000-4000-8000-0000000000a2', site_code: 'BNG-007', site_name: 'Al-Fuwayhat', region_id: 5, health: 'amber', score: 74.9, band: 'amber', tasks: 80, docs: 70, snags: 70, delay: 85 },
  { site_id: '00000000-0000-4000-8000-0000000000a3', site_code: 'TRP-021', site_name: 'Ghout al-Shaal', region_id: 1, health: 'green', score: 91.2, band: 'green', tasks: 95, docs: 88, snags: 95, delay: 100 },
  { site_id: '00000000-0000-4000-8000-0000000000a4', site_code: 'MSR-003', site_name: 'Zawiyat al-Dahmani', region_id: 3, health: 'green', score: 96.5, band: 'green', tasks: 97, docs: null as number | null, snags: 100, delay: 100 },
  { site_id: '00000000-0000-4000-8000-0000000000a5', site_code: 'SBH-002', site_name: 'Old Fort', region_id: 4, health: null as string | null, score: null as number | null, band: null as string | null, tasks: null as number | null, docs: null as number | null, snags: 100, delay: 100 },
] as { site_id: string; site_code: string; site_name: string; region_id: number; health: string | null; score: number | null; band: string | null; tasks: number | null; docs: number | null; snags: number; delay: number }[];

const COUNTERS_MOCK = {
  available: true,
  kpis: [

  ],
  pending_kpis: [] as string[],
  site_master_menus: [
    { code: 'CW', name_en: 'Civil Works', name_ar: 'الأعمال المدنية', sites: 96 },
    { code: 'TE', name_en: 'Installation (TE)', name_ar: 'التركيبات', sites: 88 },
    { code: 'OM', name_en: 'O&M', name_ar: 'التشغيل والصيانة', sites: 40 },
  ],
  sla_totals: { open_tasks: 160, breach: 20, at_risk: 13 },
  sla_by_stage: [
    { stage_code: 'SITE_ACQ', stage_name: 'Site acquisition', stage_name_ar: 'اقتناء الموقع', open_tasks: 48, breach: 6, at_risk: 4, breach_pct: 12.5, at_risk_pct: 8.3 },
    { stage_code: 'CIVIL', stage_name: 'Civil works', stage_name_ar: 'الأعمال المدنية', open_tasks: 70, breach: 9, at_risk: 6, breach_pct: 12.9, at_risk_pct: 8.6 },
    { stage_code: 'COMMISSION', stage_name: 'Commissioning', stage_name_ar: 'التشغيل والتجهيز', open_tasks: 42, breach: 5, at_risk: 3, breach_pct: 11.9, at_risk_pct: 7.1 },
  ],
  sites_total: 120,
};

/** The mock accounts see every region; the module comes from their navigation list (the real API checks `dashboard.view`). */
const canUse = (): boolean => !!viewer()?.nav.includes('dashboard');
/** In the mock the Project Manager account (`pm`, a System Admin) enters manual values and decides delay periods; the real API decides by role, grant and matrix. */
const canEdit = (): boolean => viewer()?.key === 'pm';
/** L1 proposes delay periods too (Q182): in the mock the site engineer account as well as `pm`. */
const canPropose = (): boolean => canEdit() || viewer()?.key === 'engineer';
const firstOfMonth = (): string => `${tripoliToday().slice(0, 7)}-01`;

const bad = (q: URLSearchParams) => {
  const ref = q.get('ref_date');
  if (ref && !/^\d{4}-\d{2}-\d{2}$/.test(ref)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/ref_date', code: 'invalid' }] });
  if (q.get('region_id') && !/^[1-7]$/.test(q.get('region_id')!)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/region_id', code: 'invalid' }] });
  if (q.get('view') && !['CW', 'TE', 'OM'].includes(q.get('view')!)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/view', code: 'unknown_view' }] });
  return null;
};
const fields = (path: string, code: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code }] });

// ---------------------------------------------------------------- mock state (per mock database, so resetDb() starts it again)
type Value = { id: string; item_code: string; version: number; value_pct: number; effective_date: string; reason: string; created_at: string; by: string; source: string; historical_correction: boolean };
type Plan = { id: string; item_code: string; version: number; points: ManualPlanPoint[]; reason: string; source: string; created_at: string; by: string };
type MineTab = { order: string[]; hidden: string[]; half?: string[]; sections?: Record<string, string>; version: number };
type Tpl = { id: string; name: string; layouts: Record<string, { order: string[]; hidden: string[] }>; created_at: string };
type CheckItem = { id: string; position: number; label: string; done: boolean; done_by: { id: string; display_name: string } | null; done_at: string | null };
type OmSite = { site_id: string; site_code: string; name: string; name_ar: string | null; region_id: number; project_id: string | null; stage: string; spare_status: string | null; spare_ref: string | null; fault_ref: string | null; customer_site_ref: string | null; sub_wo_ref: string | null; evidence_ref: string | null; retention_percent: number | null; version: number; updated_at: string | null; site_path: string; hub_path: string };
type State = { checklists: Record<string, CheckItem[]>; values: Value[]; plans: Plan[]; periods: Record<string, DelayPeriod[]>; variant: PipelineVariant; mine: Record<string, Record<string, MineTab>>; tpls: Record<string, Tpl[]>; omSites?: OmSite[] };
const states = new WeakMap<Db, State>();
const S = (): State => {
  const d = db();
  let s = states.get(d);
  if (!s) { s = { checklists: {}, values: [], plans: [], periods: {}, variant: 'A', mine: {}, tpls: {} }; states.set(d, s); }
  return s;
};

/** Q349: the pipeline style in force (the site page follows the same setting as the dashboard). */
export const pipelineVariant = (): PipelineVariant => S().variant;

/** The value of an item in force on a date (latest effective date on or before it, then the highest version). */
function manualInForce(code: string, on: string): Value | undefined {
  return S().values.filter((v) => v.item_code === code && v.effective_date <= on).sort((a, b) => (b.effective_date.localeCompare(a.effective_date)) || b.version - a.version)[0];
}

/** The planned % of a plan on a date (the rule of ps_plan_pct, 0059): 0 before the first point, a straight line between, the last value after. */
export function planPct(points: ManualPlanPoint[], on: string): number {
  const pts = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const prev = [...pts].reverse().find((x) => x.date <= on);
  const next = pts.find((x) => x.date > on);
  if (!prev) return 0;
  if (!next) return prev.planned_pct;
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  return Math.round((prev.planned_pct + ((next.planned_pct - prev.planned_pct) * (day(on) - day(prev.date))) / (day(next.date) - day(prev.date))) * 1000) / 1000;
}
const planOf = (code: string): Plan | undefined => S().plans.filter((x) => x.item_code === code).sort((a, b) => b.version - a.version)[0];

function manualList() {
  const today = tripoliToday();
  const me = viewer();
  const items: ManualItem[] = CENTRAL_ITEMS.map((c) => {
    const cur = manualInForce(c.code, today);
    const history = S().values.filter((v) => v.item_code === c.code).sort((a, b) => b.version - a.version).map((v) => ({
      id: v.id, version: v.version, value_pct: v.value_pct, effective_date: v.effective_date, reason: v.reason, created_at: v.created_at, in_force: v.id === cur?.id,
      entered_by: { id: v.by, display_name: me?.name ?? 'Demo User 01', employee_id: me?.employee_id ?? null }, source: v.source, historical_correction: v.historical_correction,
    }));
    const pl = planOf(c.code);
    return {
      item_code: c.code, name_en: c.name_en, name_ar: c.name_ar, weight: c.weight, activity_code: c.act, activity_name_en: c.act_en, activity_name_ar: c.act_ar,
      current: cur ? { value_pct: cur.value_pct, effective_date: cur.effective_date, version: cur.version, source: cur.source } : null, history,
      plan: pl ? { id: pl.id, version: pl.version, points: pl.points, reason: pl.reason, source: pl.source, created_at: pl.created_at, planned_pct_today: planPct(pl.points, today),
        entered_by: { id: pl.by, display_name: me?.name ?? 'Demo User 01', employee_id: me?.employee_id ?? null } } : null,
    };
  });
  return { as_of: today, can_edit: canEdit(), can_correct_history: canEdit(), open_period_from: firstOfMonth(), items,
    without_value: items.filter((i) => i.weight > 0 && !i.current).length, without_plan: items.filter((i) => i.weight > 0 && !i.plan).length };
}

const PARTIES: DelayParty[] = ['gecol', 'hlc', 'client', 'contractor', 'external', 'sham'];
const me = () => { const v = viewer(); return { id: v?.key ?? 'user', display_name: v?.name ?? 'User', employee_id: v?.employee_id ?? null }; };

// Mock of GET /dashboard (contract 0.7.2, 0.11.0). An account without `dashboard` in its navigation gets the module_forbidden answer.

// ---------------------------------------------------------------- 0.15.585: per-user dashboard widgets (personal: keyed by the signed-in account)
const who = (): string => viewer()?.key ?? 'anon';
const mineOf = (): Record<string, MineTab> => (S().mine[who()] ??= {});
const tplsOf = (): Tpl[] => (S().tpls[who()] ??= []);
const dupCards = (o: string[], h: string[]) => new Set([...o, ...h]).size !== o.length + h.length;
const widgetHandlers = [
  http.get(`${B}/me/dashboard-layout`, () => { const g = guard(); if (g) return g; if (!canUse()) return problem(403, 'forbidden', 'No access'); return HttpResponse.json({ tabs: mineOf() }); }),
  http.put(`${B}/me/dashboard-layout/:tab`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'forbidden', 'No access');
    const tab = String(params.tab);
    if (!['pmo', 'cw', 'te'].includes(tab)) return fields('/tab', 'unknown_tab');
    const b = (await request.json()) as { order: string[]; hidden: string[]; half?: string[]; sections?: Record<string, string>; version: number };
    if (dupCards(b.order, b.hidden)) return fields('/cards', 'duplicate');
    const cur = mineOf()[tab];
    if ((cur?.version ?? 0) !== b.version) return problem(412, 'precondition_failed', 'The layout changed since you read it.');
    const next = { order: b.order, hidden: b.hidden, half: b.half ?? [], sections: b.sections ?? {}, version: (cur?.version ?? 0) + 1 };
    mineOf()[tab] = next;
    return HttpResponse.json({ tab, ...next });
  }),
  http.delete(`${B}/me/dashboard-layout/:tab`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'forbidden', 'No access');
    delete mineOf()[String(params.tab)];
    return HttpResponse.json({ tab: String(params.tab), reset: true });
  }),
  http.get(`${B}/me/dashboard-templates`, () => { const g = guard(); if (g) return g; if (!canUse()) return problem(403, 'forbidden', 'No access'); return HttpResponse.json({ items: tplsOf() }); }),
  http.post(`${B}/me/dashboard-templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'forbidden', 'No access');
    const b = (await request.json()) as { name: string; layouts: Tpl['layouts'] };
    const name = (b.name ?? '').trim();
    if (!name || name.length > 80) return fields('/name', 'invalid');
    const list = tplsOf();
    const same = list.find((x) => x.name === name);
    if (!same && list.length >= 20) return fields('/name', 'too_many');
    const row = same ?? { id: crypto.randomUUID(), name, layouts: b.layouts, created_at: new Date().toISOString() };
    row.layouts = b.layouts;
    if (!same) list.push(row);
    return HttpResponse.json({ id: row.id, name, layouts: row.layouts }, { status: 201 });
  }),
  http.post(`${B}/me/dashboard-templates/:id/apply`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'forbidden', 'No access');
    const t = tplsOf().find((x) => x.id === params.id);
    if (!t) return problem(404, 'not_found', 'Not found');
    for (const [tab, l] of Object.entries(t.layouts)) mineOf()[tab] = { order: l.order, hidden: l.hidden, version: (mineOf()[tab]?.version ?? 0) + 1 };
    return HttpResponse.json({ tabs: mineOf() });
  }),
  http.delete(`${B}/me/dashboard-templates/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'forbidden', 'No access');
    S().tpls[who()] = tplsOf().filter((x) => x.id !== params.id);
    return HttpResponse.json({ id: String(params.id), deleted: true });
  }),
];

const OM_STAGES = ['IN_EXECUTION', 'READINESS', 'PAC', 'HYPERCARE_DLP', 'FAULT', 'CUSTOMER_SITE', 'FAC', 'RETENTION'];
const omSites = (): OmSite[] => (S().omSites ??= SITE_HEALTH.map((x, i) => ({
  site_id: x.site_id, site_code: x.site_code, name: x.site_name, name_ar: null, region_id: x.region_id,
  project_id: null, stage: OM_STAGES[i % OM_STAGES.length], spare_status: null, spare_ref: null,
  fault_ref: null, customer_site_ref: null, sub_wo_ref: null, evidence_ref: null,
  retention_percent: null, version: 1, updated_at: null,
  site_path: `/sites/${x.site_id}?workspace=om&view=OM`, hub_path: '/sites?layout=hub&scope=om',
})));
const omWorkspaceBody = () => {
  const sites = omSites();
  const stages: Record<string, number> = {};
  for (const site of sites) stages[site.stage] = (stages[site.stage] ?? 0) + 1;
  return {
    enabled: true,
    settings: { enabled: true, hypercare_days: 30, dlp_months: 12, retention_percent: 5, require_spare_at_pac: true, require_customer_site_for_fault: true, customer_links_enabled: true, ask_can_execute: false },
    external: false,
    workspaces: [
      { key: 'portfolio', allowed: true, path: '/portfolio' },
      { key: 'delivery', allowed: true, path: '/sites?layout=hub' },
      { key: 'om', allowed: true, path: '/dashboard?workspace=om' },
    ],
    default_workspace: 'om',
    settings_list: [{ key: 'om.workspace', screen: '/settings/om-workspace', enabled: true }],
    cfg: { enabled: true, hypercare_days: 30, dlp_months: 12, ask_can_execute: false },
    role_default_workspace: 'delivery',
    dashboard: {
      stages,
      stage_counts: stages,
      registers: { readiness_handover: 2, acceptance_tests: 3, warranty_dlp: 4, issues: 1, corrective_work_orders: 2 },
      sites, hypercare_days: 30, dlp_months: 12,
      site_hub_route: '/sites?layout=hub&scope=om', mobile_route: '/field', qr_route: '/qr',
      share_via_existing_share_links: true, customer_links_enabled: true,
    },
    customer_links: [
      { kind: 'portal', path: '/portal' },
      { kind: 'dashboard_share', path: '/dashboard?workspace=om' },
      { kind: 'site_hub', path: '/sites?layout=hub&scope=om' },
    ],
    ask: { can_execute: false, external_blocked: true, visible: true },
    settings_visibility: { visible: canEdit(), path: '/admin/settings/screens/om-workspace' },
  };
};

export const dashboardHandlers = [
  // 0.15.999746: O&M workspace inside the Dashboard engine.
  http.get(`${B}/dashboard/om-workspace`, () => { const g = guard(); if (g) return g; if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard'); return HttpResponse.json(omWorkspaceBody()); }),
  http.post(`${B}/dashboard/om-workspace/sites/:site_id/lifecycle`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const site = omSites().find((x) => x.site_id === params.site_id);
    if (!site) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as Record<string, unknown>;
    const to = String(b.to_stage ?? '');
    const from = site.stage;
    if (OM_STAGES.indexOf(to) !== OM_STAGES.indexOf(from) + 1 && !(site.version === 0 && to === 'IN_EXECUTION')) {
      return problem(409, 'invalid_transition', 'The O&M lifecycle moves one step at a time.');
    }
    if (to === 'PAC' && (b.spare_status !== 'available' || !String(b.spare_ref ?? '').trim())) return fields('/spare_ref', 'required');
    if (to === 'FAULT' && !String(b.fault_ref ?? '').trim()) return fields('/fault_ref', 'required');
    if (to === 'CUSTOMER_SITE' && (!String(b.customer_site_ref ?? '').trim() || !String(b.sub_wo_ref ?? '').trim())) return fields('/customer_site_ref', 'required');
    if (to === 'FAC' && !String(b.evidence_ref ?? '').trim()) return fields('/evidence_ref', 'required');
    site.stage = to;
    site.version += 1;
    site.updated_at = new Date().toISOString();
    if (typeof b.spare_status === 'string') site.spare_status = b.spare_status;
    for (const k of ['spare_ref', 'fault_ref', 'customer_site_ref', 'sub_wo_ref', 'evidence_ref'] as const) {
      if (typeof b[k] === 'string') site[k] = b[k] as string;
    }
    if (to === 'RETENTION') site.retention_percent = typeof b.retention_percent === 'number' ? b.retention_percent : 5;
    return HttpResponse.json({
      site_id: site.site_id, site_code: site.site_code, from_stage: from, stage: site.stage, version: site.version,
      spare_status: site.spare_status, spare_ref: site.spare_ref, fault_ref: site.fault_ref,
      customer_site_ref: site.customer_site_ref, sub_wo_ref: site.sub_wo_ref, evidence_ref: site.evidence_ref,
      retention_percent: site.retention_percent, work_order_record_id: null,
      ask: { can_execute: false, external_blocked: true },
    }, { status: 201 });
  }),
  // 0.15.402 (0561): dashboard share links (M9: the GET handler was missing; the list starts empty).
  http.get(`${B}/dashboard/share-links`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  // 999686: public share links are off by default in the mock, like the real settings seed.
  http.get(`${B}/dashboard/share-links/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ public_enabled: false, allowed_targets: ['dashboard'], max_ttl_days: 30, kill_switch: false, allow_contacts: false, allow_prices: false, passcode_required_sensitive: true, rate_limit_per_min: 60, expiry_warning_days: 3, version: 1, can_edit: false }); }),
  http.put(`${B}/dashboard/share-links/settings`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ ...b, version: 2, can_edit: true }); }),
  http.post(`${B}/dashboard/share-links/kill-switch`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { on?: boolean }; return HttpResponse.json({ public_enabled: false, allowed_targets: ['dashboard'], max_ttl_days: 30, kill_switch: b.on === true, allow_contacts: false, allow_prices: false, passcode_required_sensitive: true, rate_limit_per_min: 60, expiry_warning_days: 3, version: 2, can_edit: true }); }),
  http.post(`${B}/dashboard/share-links`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { label?: string; params?: Record<string, string>; is_public?: boolean; target_kind?: string; target_id?: string }; const token = 'mocksharetoken000000000000000000'; return HttpResponse.json({ id: '00000000-0000-4000-8000-000000000179', label: b.label ?? '', params: b.params ?? {}, target_kind: b.target_kind ?? 'dashboard', target_id: b.target_id ?? null, project_id: null, is_public: b.is_public === true, view_count: 0, max_views: null, expires_at: new Date(Date.now() + 30 * 86400000).toISOString(), token, path: b.is_public ? `/api/v1/public/share/${token}` : `/dashboard/shared/${token}` }, { status: 201 }); }),
  http.get(`${B}/dashboard`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const q = new URL(request.url).searchParams;
    return bad(q) ?? HttpResponse.json(buildDashboard(q, null, (code, on) => manualInForce(code, on), { variant: S().variant, plan: (code, on) => { const pl = planOf(code); return pl ? planPct(pl.points, on) : undefined; } }));
  }),
  // 0.14.5 (OV-12): the site map, built from the synthetic mock sites with synthetic coordinates spread over the mapped country. The mock accounts see every region.
  // 0.15.16 (F13): the risk matrix, data quality, swap and relocation and decisions (synthetic figures)
  http.get(`${B}/dashboard/extras`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const risks = [
      { risk_code: 'RSK-001', statement: 'Access permit delay near the airport', probability: 4, impact: 4, status: 'open', risk_owner: 'Project Manager', region_id: 1, is_global: false },
      { risk_code: 'RSK-002', statement: 'Vendor crew shortage in the south', probability: 3, impact: 5, status: 'in_progress', risk_owner: 'TE Team Lead', region_id: 7, is_global: false },
      { risk_code: 'RSK-003', statement: 'Power supply interruptions at two sites', probability: 2, impact: 3, status: 'open', risk_owner: 'Power Engineer', region_id: null, is_global: true },
      { risk_code: 'RSK-004', statement: 'Late delivery of warehouse items', probability: 2, impact: 2, status: 'open', risk_owner: 'Inventory Supervisor', region_id: 2, is_global: false },
    ];
    const cells = Array.from({ length: 25 }, (_, i) => {
      const probability = Math.floor(i / 5) + 1; const impact = (i % 5) + 1; const score = probability * impact;
      const band = score <= 4 ? 'low' : score <= 9 ? 'medium' : score <= 16 ? 'high' : 'critical';
      return { probability, impact, score, band, count: risks.filter((r) => r.probability === probability && r.impact === impact).length };
    });
    const bandCount = (b: string) => cells.filter((c) => c.band === b).reduce((n, c) => n + c.count, 0);
    const top = [...risks].map((r) => ({ ...r, score: r.probability * r.impact, band: r.probability * r.impact >= 10 ? 'high' : r.probability * r.impact >= 5 ? 'medium' : 'low' }))
      .sort((a, b) => b.score - a.score || a.risk_code.localeCompare(b.risk_code));
    const scen = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'];
    return HttpResponse.json({
      as_of: new Date().toISOString(), scope_regions: null, counters: COUNTERS_MOCK,
      risk_matrix: {
        available: true, open_total: risks.length, invalid_total: 0, cells,
        bands: [
          { band: 'low', min: 1, max: 4, count: bandCount('low') }, { band: 'medium', min: 5, max: 9, count: bandCount('medium') },
          { band: 'high', min: 10, max: 16, count: bandCount('high') }, { band: 'critical', min: 20, max: 25, count: bandCount('critical') },
        ],
        top_open_risks: top,
      },
      data_quality: {
        available: true, sites_checked: 120, sites_with_gaps: 14, gaps_total: 19,
        by_kind: [{ kind: 'missing_actual_date', field: null, count: 15 }, { kind: 'missing_field', field: 'delivery_scenario', count: 4 }],
      },
      swap_relocation: {
        available: true, unscenarioed: 4,
        rows: scen.map((sc, i) => ({ scenario: sc, sites_total: 20 + i * 5, by_overall_status: { not_started: 4, in_progress: 10 + i, on_hold: 1, completed: 5, cancelled: 0 } })),
      },
      decisions: {
        available: true,
        items: top.slice(0, 4).map((r) => ({ tag: r.band === 'high' ? 'act_now' : 'watch', risk_code: r.risk_code, statement: r.statement, score: r.score, band: r.band, risk_owner: r.risk_owner, region_id: r.region_id })),
      },
    });
  }),
  // 0.15.896: the On-Air board of the regions, a fixed demo board for the current month
  http.get(`${B}/dashboard/on-air-board`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const today = tripoliToday();
    const row = (rank: number, id: number, code: string, en: string, ar: string, sites: number, total: number, tm: number, lm: number, st: number, best: number) => ({
      rank, region_id: id, code, name_en: en, name_ar: ar, sites, on_air_total: total, on_air_pct: Math.round((total / sites) * 1000) / 10, this_month: tm, last_month: lm, streak_months: st, best_streak_months: best,
    });
    return HttpResponse.json({
      available: true, as_of: today, month: today.slice(0, 7),
      items: [row(1, 1, 'Tripoli', 'Tripoli', 'طرابلس', 40, 18, 4, 3, 5, 5), row(2, 4, 'Benghazi', 'Benghazi', 'بنغازي', 30, 11, 2, 2, 3, 4), row(2, 2, 'Middle', 'Middle', 'الوسط', 25, 7, 2, 2, 3, 3), row(4, 7, 'Sebha', 'Sebha', 'سبها', 12, 1, 0, 1, 0, 1)],
    });
  }),
  // 0.15.869: weekly issues opened against closed, a fixed demo series ending in the current ISO week
  http.get(`${B}/dashboard/issues-trend`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const weeks = Number(new URL(request.url).searchParams.get('weeks') ?? 12);
    if (!Number.isInteger(weeks) || weeks < 4 || weeks > 52) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/weeks', code: 'too_small' }] });
    const today = new Date(`${tripoliToday()}T00:00:00Z`);
    const monday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000);
    let open = 14;
    const items = Array.from({ length: weeks }, (_, i) => {
      const ws = new Date(monday.getTime() - (weeks - 1 - i) * 7 * 86_400_000);
      const we = new Date(Math.min(ws.getTime() + 6 * 86_400_000, today.getTime()));
      const opened = 2 + (i % 4), closed = 1 + ((i * 3) % 4);
      open = Math.max(0, open + opened - closed);
      return { week_start: ws.toISOString().slice(0, 10), week_end: we.toISOString().slice(0, 10), opened, closed, open_end: open };
    });
    return HttpResponse.json({ available: true, weeks, as_of: tripoliToday(), items });
  }),
  // 0.15.593: warehouse stock per item group, a fixed demo set (flows scale with the period)
  http.get(`${B}/dashboard/warehouse-stock`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const u = new URL(request.url);
    const to = u.searchParams.get('to') ?? tripoliToday(), from = u.searchParams.get('from') ?? to;
    if (from > to) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/from', code: 'invalid_range' }] });
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    const k = days / 30;
    const mk = (group: string, items: number, mixed: boolean, rec: number, iss: number, ret: number, oh: number, res: number) => ({
      group, items, mixed_units: mixed, received: Math.round(rec * k), issued: Math.round(iss * k), returned: Math.round(ret * k), on_hand: oh, reserved: res, available: oh - res,
      by_region: [{ region_id: 1, issued: Math.round(iss * k * 0.6), returned: Math.round(ret * k * 0.5) }, { region_id: 5, issued: Math.round(iss * k * 0.4), returned: Math.round(ret * k * 0.5) }],
    });
    const groups = [mk('Antennas', 6, false, 120, 80, 6, 340, 20), mk('Cables', 12, true, 4000, 2500, 120, 9200, 300), mk('Power', 9, false, 60, 45, 3, 150, 10)];
    const sum = (f: 'received' | 'issued' | 'returned' | 'on_hand' | 'reserved' | 'available') => groups.reduce((n, x) => n + x[f], 0);
    return HttpResponse.json({ from, to, totals: { received: sum('received'), issued: sum('issued'), returned: sum('returned'), on_hand: sum('on_hand'), reserved: sum('reserved'), available: sum('available') }, groups });
  }),
  // 0.15.4136 (ISDP-06): EHS / Permit to Work live card, a fixed demo set in the caller's scope
  http.get(`${B}/dashboard/ehs-ptw`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    return HttpResponse.json({
      available: true, scope_regions: null,
      ptw_by_status: [{ status: 'Active', count: 6 }, { status: 'Approved', count: 3 }, { status: 'Requested', count: 4 }],
      ptw_active: 6, ptw_stop_work: 1, ptw_expired_open: 1, ptw_extensions: 3, ptw_expiring_7d: 2,
      certificates_expiring_30d: 5, certificates_expired: 2, ppe_inspection_due_30d: 7,
    });
  }),
  // 0.15.4136 (ISDP-06): the AI/Ask draft summary of one Permit to Work; read only, never an approval
  http.get(`${B}/dashboard/ehs-ptw/ai-draft/:record_id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    return HttpResponse.json({
      draft: true, register_key: 'permit_to_work', record_id: String(params.record_id),
      ptw_no: 'PTW-001', work_type: 'TowerClimb', hazard_level: 'High', status: 'Requested',
      valid_from: tripoliToday(), valid_to: tripoliToday(), hazards: 'Fall from height', controls: 'Harness and rescue plan', executor: null, extension_count: '0',
      checks: { jsa_tra: 'Done', toolbox_talk: 'Done', ppe_verified: 'Done', certificates_verified: 'Done', rescue_plan: 'Done', loto: 'N/A' },
      note: 'Draft summary for AI/Ask; a person reviews and approves, the draft never approves.',
    });
  }),
  // 0.15.9999: site health list, a fixed demo set; the real colour comes from the shared thresholds store in the API
  http.get(`${B}/dashboard/site-health`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const u = new URL(request.url);
    const health = u.searchParams.get('health'), q = (u.searchParams.get('q') ?? '').toLowerCase();
    const rg = u.searchParams.get('region_id');
    const all = SITE_HEALTH.filter((s) => (!rg || String(s.region_id) === rg) && (!q || s.site_code.toLowerCase().includes(q) || s.site_name.toLowerCase().includes(q)));
    const items = all.filter((s) => !health || s.health === health).slice(0, Number(u.searchParams.get('limit') ?? 50)).map(({ site_id, site_code, site_name, region_id, health: h }) => ({ site_id, site_code, site_name, region_id, health: h }));
    const n = (b: string | null) => all.filter((s) => s.health === b).length;
    return HttpResponse.json({
      total: all.filter((s) => !health || s.health === health).length,
      counts: { green: n('green'), amber: n('amber'), red: n('red'), unscored: n(null) }, items,
    });
  }),
  // 0.15.0884: the four factors behind one site's health score, the second reading beside the list colour
  http.get(`${B}/dashboard/site-health/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const s = SITE_HEALTH.find((x) => x.site_id === params.id);
    if (!s) return problem(404, 'not_found', 'There is no such site');
    return HttpResponse.json({
      site_id: s.site_id, site_code: s.site_code, site_name: s.site_name, region_id: s.region_id, score: s.score, band: s.band, bands: { green: 85, amber: 70 },
      factors: [
        { code: 'tasks', weight: 40, value: s.tasks, count: s.tasks === null ? 0 : 12, excluded: s.tasks === null },
        { code: 'docs', weight: 20, value: s.docs, count: s.docs === null ? 0 : 6, excluded: s.docs === null },
        { code: 'snags', weight: 25, value: s.snags, count: s.snags === 100 ? 0 : 2, excluded: false },
        { code: 'delay', weight: 15, value: s.delay, count: s.delay === 100 ? 0 : 1, excluded: false },
      ],
    });
  }),
  // 0.15.96: the follow-up sections (procurement and materials), synthetic figures
  // 0.15.594: a custom metric widget, a fixed demo value; the real value is read from the register by the API
  http.get(`${B}/dashboard/custom-widgets/:code`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const w = customWidgetItems().find((x) => x.code === params.code);
    if (!w) return problem(404, 'not_found', 'There is no such widget');
    const by_state = w.chart && w.chart !== 'none' ? [{ state: 'active', count: 12 }, { state: 'draft', count: 5 }] : [];
    const value = w.measure === 'count' ? 17 : w.measure === 'share' ? 42.5 : 6.3;
    return HttpResponse.json({
      code: w.code, name_en: w.name_en, name_ar: w.name_ar ?? '', register_key: w.register_key, measure: w.measure, chart: w.chart ?? 'none',
      available: true, reason: null, value, unit: w.measure === 'count' ? 'count' : w.measure === 'share' ? 'pct' : 'days', matching: 17, total: 40, by_state,
      ...(w.chart === 'list' ? { rows: [{ entity_id: '00000000-0000-4000-8000-000000000001', site_code: 'S-001', state: 'approved', updated_at: '2026-11-29T08:00:00Z' }, { entity_id: '00000000-0000-4000-8000-000000000002', site_code: 'S-002', state: 'entry', updated_at: '2026-11-28T08:00:00Z' }] } : {}),
    });
  }),
  http.get(`${B}/dashboard/ops`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    return HttpResponse.json({
      as_of: new Date().toISOString(), scope_regions: null,
      procurement: {
        available: true, open_total: 14,
        pr_wait: { buckets: [{ key: 'd0_7', count: 2 }, { key: 'd8_14', count: 3 }, { key: 'd15_30', count: 1 }, { key: 'over_30', count: 1 }], total: 7, oldest_days: 41 },
        po_wait: { buckets: [{ key: 'd0_7', count: 4 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 1 }, { key: 'over_30', count: 0 }], total: 7, oldest_days: 22 },
        materials: {
          available: true, receive_pct: 62.5, required_total: 800, dispatched_total: 500, sites_short: 3,
          top_shortages: [
            { site_id: '00000000-0000-4000-8000-000000000101', site_code: 'TR101', item_code: 'PWR-001', item_name: 'Rectifier module', missing: 4, required: 6, dispatched: 2, contractor: 'A&T Global' },
            { site_id: '00000000-0000-4000-8000-000000000102', site_code: 'TR102', item_code: 'MW-014', item_name: 'ODU 7GHz', missing: 2, required: 4, dispatched: 2, contractor: 'A&T Global' },
          ],
          by_contractor: [
            { party_id: '00000000-0000-4000-8000-000000000201', name: 'A&T Global', sites: 2, missing_lines: 2, missing_qty: 6 },
            { party_id: null, name: '', sites: 1, missing_lines: 1, missing_qty: 3 },
          ],
        },
      },
      gecol_hlc: {
        gecol: {
          available: true, in_scope: 18, powered: 9, no_record: 2, civil_ready_no_power: 3,
          waiting: { buckets: [{ key: 'd0_7', count: 1 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 2 }, { key: 'over_30', count: 2 }], total: 7, oldest_days: 58 },
        },
        hlc: {
          available: true, in_scope: 21, in_service: 12, no_record: 1, installed_not_in_service: 2,
          waiting: { buckets: [{ key: 'd0_7', count: 3 }, { key: 'd8_14', count: 1 }, { key: 'd15_30', count: 1 }, { key: 'over_30', count: 1 }], total: 6, oldest_days: 34 },
        },
      },
      permits_hse: {
        available: true, total: 26,
        by_status: [
          { status: 'Approved', count: 15 },
          { status: 'Applied', count: 7 },
          { status: 'Rejected', count: 3 },
          { status: 'N/A', count: 1 },
        ],
        waiting: 7, sites_without_permit: 5, expiring_14: 4, expired: 2, stop_work_active: 1,
        ptw: {
          open: 9, with_gaps: 4,
          gaps: [
            { key: 'loto', count: 3 },
            { key: 'rescue_plan', count: 2 },
            { key: 'toolbox_talk', count: 1 },
          ],
        },
      },
      // 0.15.202: the contractor and supplier scorecard, synthetic figures, no amounts
      contractor_scorecard: {
        available: true, parties: 12,
        by_level: { green: 7, amber: 3, red: 1, none: 1 },
        avg_delay_days: 6.4, on_time_pct: 81.2, quality_fail_pct: 4.8,
        snags: { total: 160, open: 34, overdue: 30, returned: 12 },
        quality: { total: 125, failed: 6 },
        worst: [
          { party_id: '00000000-0000-4000-8000-000000000201', name: 'A&T Global', type: 'contractor', level: 'red', delay_days: 21, snags_overdue: 12, quality_failed: 3 },
          { party_id: '00000000-0000-4000-8000-000000000202', name: 'Delta Towers', type: 'contractor', level: 'amber', delay_days: 9, snags_overdue: 7, quality_failed: 1 },
          { party_id: '00000000-0000-4000-8000-000000000203', name: 'Sahara Power', type: 'supplier', level: 'amber', delay_days: 5, snags_overdue: 4, quality_failed: 2 },
          { party_id: '00000000-0000-4000-8000-000000000204', name: 'Nile Works', type: 'contractor', level: 'green', delay_days: 2, snags_overdue: 3, quality_failed: 0 },
          { party_id: '00000000-0000-4000-8000-000000000205', name: 'Med Links', type: 'supplier', level: 'green', delay_days: 0, snags_overdue: 2, quality_failed: 0 },
        ],
      },
      // 0.15.203: quality, snags and NCR, synthetic figures
      quality: {
        available: true,
        snags: { open: 34, closed: 126, avg_close_days: 9.6, returned_open: 5 },
        ncrs: { open: 6, closed: 41, avg_close_days: 14.2 },
        first_pass_pct: 92.4,
        qc_points: { total: 48, kcp: 30, smart_qc: 18, pass: 41, fail: 7, pending: 5, approved: 36, rejected: 5, rework: 2, skipped: 0, critical_failed: 2, blocking_open: 3, snags_created: 7, ncrs_created: 4, pass_rate: 85.4 },
      },
      // 0.15.207: contractors side by side, synthetic figures
      compare: {
        available: true,
        contractors: [
          { party_id: '00000000-0000-4000-8000-000000000201', name: 'A&T Global', type: 'contractor', level: 'red', delay_days: 21, snags_open: 14, snags_overdue: 12, quality_total: 30, quality_failed: 3, quality_fail_pct: 10 },
          { party_id: '00000000-0000-4000-8000-000000000202', name: 'Delta Towers', type: 'contractor', level: 'amber', delay_days: 9, snags_open: 9, snags_overdue: 7, quality_total: 25, quality_failed: 1, quality_fail_pct: 4 },
          { party_id: '00000000-0000-4000-8000-000000000203', name: 'Sahara Power', type: 'supplier', level: 'amber', delay_days: 5, snags_open: 6, snags_overdue: 4, quality_total: 20, quality_failed: 2, quality_fail_pct: 10 },
          { party_id: '00000000-0000-4000-8000-000000000204', name: 'Nile Works', type: 'contractor', level: 'green', delay_days: 2, snags_open: 4, snags_overdue: 3, quality_total: 40, quality_failed: 0, quality_fail_pct: 0 },
        ],
      },
      // 0.15.206: restricted financial summary, synthetic figures (the mock viewer is a configured reader)
      finance: {
        available: true,
        advances: { total: 14, open: 9, hidden_amounts: 1 },
        amounts: { approved: 182000, disbursed: 151500, returned: 12300, open_disbursed: 96400 },
        open_aging: { buckets: [{ key: 'd0_7', count: 2 }, { key: 'd8_14', count: 3 }, { key: 'd15_30', count: 2 }, { key: 'over_30', count: 2 }], total: 9, oldest_days: 52 },
        invoices: { open: 6, overdue: 2, aging: { buckets: [{ key: 'd0_7', count: 1 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 2 }, { key: 'over_30', count: 1 }], total: 6, oldest_days: 41 } },
        achievement: { assignments: 8, completed: 3, completion_pct: 37.5, disbursed_on_completed: 48200, disbursed_on_open_work: 103300 },
      },
      // 0.15.367: phase scope, synthetic figures
      phase_scope: {
        available: true,
        phases: [
          { phase: 'Phase 1', sites: 40, completed: 12, in_progress: 20, not_started: 6, on_hold: 2, on_air: 18, progress_pct: 45, target_sites: 40 },
          { phase: 'Phase 2', sites: 60, completed: 4, in_progress: 30, not_started: 24, on_hold: 2, on_air: 9, progress_pct: 15, target_sites: 60 },
          { phase: null, sites: 5, completed: 0, in_progress: 1, not_started: 4, on_hold: 0, on_air: 0, progress_pct: 0, target_sites: 5 },
        ],
        total: { phase: null, sites: 105, completed: 16, in_progress: 51, not_started: 34, on_hold: 4, on_air: 27, progress_pct: 25.7, target_sites: 105 },
        monthly_on_air_auto: { value: 20, source: 'derived', derived: 20, remaining: 78, planned_end: '2027-03-15', months_left: 4 },
      },
      // 0.15.563: invoices, pending warehouse movements, stale open risks and issues, synthetic figures
      invoices_due: {
        available: true, open: 31, overdue: 9, due_soon: 6, no_due_date: 2,
        overdue_aging: { buckets: [{ key: 'd0_7', count: 4 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 2 }, { key: 'over_30', count: 1 }], total: 9, oldest_days: 52 },
        age_aging: { buckets: [{ key: 'd0_7', count: 8 }, { key: 'd8_14', count: 9 }, { key: 'd15_30', count: 8 }, { key: 'over_30', count: 6 }], total: 31, oldest_days: 77 },
      },
      warehouse_pending: {
        available: true, pending: 12, by_state: [{ state: 'entry', count: 5 }, { state: 'in_review', count: 4 }, { state: 'in_approval', count: 3 }],
        aging: { buckets: [{ key: 'd0_7', count: 6 }, { key: 'd8_14', count: 3 }, { key: 'd15_30', count: 2 }, { key: 'over_30', count: 1 }], total: 12, oldest_days: 33 },
      },
      stale_open: {
        available: true, stale_days: 30, risks: { open: 14, stale: 5 }, issues: { open: 22, stale: 7 },
        idle_aging: { buckets: [{ key: 'd0_7', count: 0 }, { key: 'd8_14', count: 0 }, { key: 'd15_30', count: 8 }, { key: 'over_30', count: 4 }], total: 12, oldest_days: 91 },
      },
      // 0.15.205: change requests and overdue meeting actions, synthetic figures
      changes_meetings: {
        available: true,
        changes: {
          available: true, pending: 7, approved_not_applied: 2,
          by_kind: [{ kind: 'scope_change', count: 4 }, { kind: 'date_change', count: 2 }, { kind: 'suspension', count: 1 }],
          pending_aging: { buckets: [{ key: 'd0_7', count: 3 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 1 }, { key: 'over_30', count: 1 }], total: 7, oldest_days: 38 },
        },
        actions: {
          available: true, open: 19, overdue: 8, no_due_date: 3,
          overdue_aging: { buckets: [{ key: 'd0_7', count: 3 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 2 }, { key: 'over_30', count: 1 }], total: 8, oldest_days: 41 },
        },
      },
            // 0.15.204: pending approvals bottleneck, synthetic figures
      approvals: {
        available: true, total: 23, review: 14, approve: 9, unassigned: 3,
        waiting: { buckets: [{ key: 'd0_7', count: 9 }, { key: 'd8_14', count: 6 }, { key: 'd15_30', count: 5 }, { key: 'over_30', count: 3 }], total: 23, oldest_days: 47 },
        by_role: [
          { role_id: '00000000-0000-4000-8000-000000000301', name_en: 'Project Manager', name_ar: 'مدير المشروع', count: 9, oldest_days: 47, buckets: [{ key: 'd0_7', count: 3 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 2 }, { key: 'over_30', count: 2 }] },
          { role_id: '00000000-0000-4000-8000-000000000302', name_en: 'QC Engineer', name_ar: 'مهندس الجودة', count: 6, oldest_days: 22, buckets: [{ key: 'd0_7', count: 3 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 1 }, { key: 'over_30', count: 0 }] },
          { role_id: '00000000-0000-4000-8000-000000000303', name_en: 'Finance Officer', name_ar: 'مسؤول المالية', count: 5, oldest_days: 12, buckets: [{ key: 'd0_7', count: 2 }, { key: 'd8_14', count: 2 }, { key: 'd15_30', count: 1 }, { key: 'over_30', count: 0 }] },
        ],
      },
    });
  }),
  http.get(`${B}/dashboard/alerts-strip`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({
      expiries: [{ register_key: 'permits_hse', name_en: 'Permits and HSE', name_ar: null, field: 'valid_to', expired: 1, soon: 3, lead_days: 30 }],
      failed_jobs: { count: 0, names: [] },
      link_health: { links: 0, orphan_rows: 0 },
      team_certs: { expired: 0, soon: 2, lead_days: 30 },
    });
  }),
  http.get(`${B}/dashboard/sparklines`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const series = (base: number) => Array.from({ length: 12 }, (_, i) => ({ date: `2026-0${1 + Math.floor(i / 4)}-${String(7 + (i % 4) * 7).padStart(2, '0')}`, actual_pct: base + i * 1.5 }));
    return HttpResponse.json({ points: 12, project: series(20), regions: [1, 2, 3].map((r) => ({ region_id: r, points: series(10 + r * 5) })) });
  }),
  http.get(`${B}/dashboard/activity-calendar`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const to = new Date(); const days = [] as { date: string; deliveries: number; approvals: number; issues: number }[];
    for (let i = 0; i < 40; i++) { const d = new Date(to.getTime() - i * 86400000 * 3); days.push({ date: d.toISOString().slice(0, 10), deliveries: i % 4, approvals: (i * 3) % 7, issues: i % 3 }); }
    days.reverse();
    const sum = (k: 'deliveries' | 'approvals' | 'issues') => days.reduce((s, d) => s + d[k], 0);
    return HttpResponse.json({ from: new Date(to.getTime() - 364 * 86400000).toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), visible: { deliveries: true, approvals: true, issues: true }, days, totals: { deliveries: sum('deliveries'), approvals: sum('approvals'), issues: sum('issues') } });
  }),
  http.get(`${B}/dashboard/site-map`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const items = Array.from({ length: SITE_COUNT }, (_, i) => mapItem(i));
    const live = items.filter((x) => x.overall_status !== 'cancelled');
    return HttpResponse.json({
      as_of: new Date().toISOString(), scope_regions: null, counters: COUNTERS_MOCK,
      counts: { total: items.length, cancelled: items.length - live.length, with_coordinates: live.filter((x) => x.has_coordinates).length, without_coordinates: live.filter((x) => !x.has_coordinates).length },
      streams: SITE_STREAMS, milestones: MAP_MILESTONES, items,
    });
  }),
  // DB-M: no invented dated history in the demo. Integration tests supply explicit date fixtures.
  http.get(`${B}/dashboard/flow`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const q = new URL(request.url).searchParams;
    const invalid = bad(q); if (invalid) return invalid;
    return HttpResponse.json({ enabled: flowConfig().enabled, config: flowConfig(), ref_date: q.get('ref_date') || tripoliToday(), source: 'dated_facts', week_start: 'monday', throughput: [], cycle: [], lead: { n: 0, excluded: 0, mean_wd: null, median_wd: null } });
  }),
  // Q116: the pipeline style; in the mock the System Admin is the `pm` account
  http.put(`${B}/dashboard/pipeline-variant`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canEdit()) return problem(403, 'action_forbidden', 'A System Admin or a dashboard administer holder chooses the pipeline style');
    const b = (await request.json()) as { variant?: string; reason?: string };
    if (b.variant !== 'A' && b.variant !== 'B') return fields('/variant', 'invalid');
    if (!b.reason || b.reason.trim().length < 3) return fields('/reason', 'required');
    S().variant = b.variant;
    return HttpResponse.json({ variant: b.variant });
  }),
  http.get(`${B}/dashboard/export`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const q = new URL(request.url).searchParams;
    const fmt = q.get('format') ?? 'xlsx';
    if (fmt !== 'xlsx' && fmt !== 'csv') return fields('/format', 'invalid');
    const d = buildDashboard(q);
    if (fmt === 'csv') {
      const csv = `${String.fromCharCode(0xfeff)}section,item,metric,value\r\nheadline,sites,active,${d.headline.sites_total}\r\n`;
      return new HttpResponse(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="PMIS_Dashboard_${d.basis.ref_date}.csv"` } });
    }
    // the mock does not build a workbook: a placeholder body with the real content type and name
    return new HttpResponse(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="PMIS_Dashboard_${d.basis.ref_date}.xlsx"` },
    });
  }),

  // ---------------------------------------------------------------- 0.15.368: Project Status (the dashboard's by-phase grouping; only group_by=phase is modelled)
  http.get(`${B}/project-status`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    const q = new URL(request.url).searchParams;
    const by = q.get('group_by') ?? 'none';
    if (by !== 'phase') return fields('/group_by', 'invalid');
    return HttpResponse.json({
      meta: { as_of: new Date().toISOString(), workflow_versions: [1], override_flagged_count: 0, overrides_excluded: true, weight_set: { id: 'ws-project-status-1', code: 'project_status', version: 3, effective_from: '2026-08-01', is_active: true } },
      scope: { kind: 'project' },
      weight_set: { id: 'ws-project-status-1', code: 'project_status', version: 3, effective_from: '2026-08-01', is_active: true },
      progress_pct: 45, planned_pct: 52, progress_vs_plan_index: 0.865, spi: 0.865, partial_index: null, plan_coverage_pct: 42, central_items_hidden: 0, central_line: null,
      sites_in_scope: 12,
      activities: [],
      rows: [
        { key: 'Phase 1', label: 'Phase 1', progress_pct: 61.4, planned_pct: 66, activities: [] },
        { key: 'Phase 2', label: 'Phase 2', progress_pct: 23.8, planned_pct: 30, activities: [] },
      ],
    });
  }),

  // ---------------------------------------------------------------- 0.7.2: the saved weekly snapshots (frozen values; the S-curve card, dashboard proposals item 2)
  http.get(`${B}/project-status/snapshots`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    // Synthetic weekly (Thursday) series: the plan runs ahead, the actual curve catches up lately.
    const planned = [25, 30, 36, 42, 48, 54, 60, 66, 71, 76, 80, 84, 87, 90];
    const actual = [22, 26, 31, 36, 41, 46, 50, 55, 60, 64, 68, 71, 74, 76.5];
    const start = new Date('2026-08-20T00:00:00Z').getTime();
    const items = planned.map((pl, i) => ({
      id: `snap-${i + 1}`,
      taken_on: new Date(start + i * 7 * 86_400_000).toISOString().slice(0, 10),
      scope: 'project',
      region_id: null,
      progress_pct: actual[i],
      planned_pct: pl,
      spi: Math.round((actual[i]! / pl) * 1000) / 1000,
      health_index: 80 + i,
      weight_set: { id: 'ws-project-status-1', code: 'project_status', version: 3, effective_from: '2026-08-01', is_active: true },
      kind: 'weekly',
      kinds: ['weekly'],
    }));
    return HttpResponse.json({ items, page: { limit: 200, next_cursor: null } });
  }),

  // ---------------------------------------------------------------- Q118
  http.get(`${B}/project-status/manual-items`, () => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    return HttpResponse.json(manualList());
  }),
  http.post(`${B}/project-status/manual-items/:code/values`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    if (!canEdit()) return problem(403, 'action_forbidden', 'Only the Project Manager enters manual values');
    const code = params.code as string;
    const item = CENTRAL_ITEMS.find((c) => c.code === code);
    const b = (await request.json()) as { value_pct?: number; effective_date?: string; reason?: string; source?: string };
    if (!item || item.weight <= 0) return fields('/item_code', 'not_central_item');
    if (typeof b.value_pct !== 'number' || b.value_pct < 0 || b.value_pct > 100) return fields('/value_pct', 'invalid');
    if (!b.effective_date || b.effective_date > tripoliToday()) return fields('/effective_date', 'in_future');
    if (!b.reason || b.reason.trim().length < 3) return fields('/reason', 'required');
    if (!b.source || b.source.trim().length < 2) return fields('/source', 'required');
    const corr = b.effective_date < firstOfMonth();
    const version = S().values.filter((v) => v.item_code === code).length + 1;
    const v: Value = { id: crypto.randomUUID(), item_code: code, version, value_pct: b.value_pct, effective_date: b.effective_date, reason: b.reason.trim(), created_at: new Date().toISOString(),
      by: viewer()?.key ?? 'pm', source: b.source.trim(), historical_correction: corr };
    S().values.push(v);
    return HttpResponse.json({ id: v.id, item_code: code, version, value_pct: v.value_pct, effective_date: v.effective_date, reason: v.reason, source: v.source, historical_correction: corr, created_at: v.created_at }, { status: 201 });
  }),
  // Q177
  http.post(`${B}/project-status/manual-items/:code/plan`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canUse()) return problem(403, 'module_forbidden', 'You cannot use dashboard');
    if (!canEdit()) return problem(403, 'action_forbidden', 'Only the Project Manager enters plans');
    const code = params.code as string;
    const item = CENTRAL_ITEMS.find((c) => c.code === code);
    if (!item || item.weight <= 0) return fields('/item_code', 'not_central_item');
    const b = (await request.json()) as { points?: ManualPlanPoint[]; target_date?: string; start_date?: string; reason?: string; source?: string };
    if (!b.reason || b.reason.trim().length < 3) return fields('/reason', 'required');
    if (!b.source || b.source.trim().length < 2) return fields('/source', 'required');
    const points = b.points ?? (b.target_date ? [...(b.start_date ? [{ date: b.start_date, planned_pct: 0 }] : []), { date: b.target_date, planned_pct: 100 }] : []);
    if (points.length === 0) return fields('/points', 'invalid');
    const sorted = [...points].sort((a, c) => a.date.localeCompare(c.date));
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.date === sorted[i - 1]!.date) return fields(`/points/${i}/date`, 'duplicate');
      if (sorted[i]!.planned_pct < sorted[i - 1]!.planned_pct) return fields(`/points/${i}/planned_pct`, 'not_cumulative');
    }
    const pl: Plan = { id: crypto.randomUUID(), item_code: code, version: S().plans.filter((x) => x.item_code === code).length + 1, points: sorted, reason: b.reason.trim(), source: b.source.trim(),
      created_at: new Date().toISOString(), by: viewer()?.key ?? 'pm' };
    S().plans.push(pl);
    return HttpResponse.json({ id: pl.id, item_code: code, version: pl.version, points: pl.points, reason: pl.reason, source: pl.source, created_at: pl.created_at }, { status: 201 });
  }),

  // ---------------------------------------------------------------- N-067 part 2: the checklist of a task (the mock account `pm` and the site engineer edit)
  http.get(`${B}/tasks/:id/checklist`, ({ params }) => {
    const g = guard(); if (g) return g;
    const items = S().checklists[params.id as string] ?? [];
    return HttpResponse.json({ task_id: params.id, can_edit: canPropose(), done: items.filter((i) => i.done).length, total: items.length, items });
  }),
  http.post(`${B}/tasks/:id/checklist`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canPropose()) return problem(403, 'action_forbidden', 'You may not edit this task');
    const b = (await request.json()) as { label?: string };
    const label = (b.label ?? '').trim();
    if (!label || label.length > 200) return fields('/label', 'invalid_length');
    const list = (S().checklists[params.id as string] ??= []);
    if (list.length >= 50) return fields('/label', 'too_many');
    const it: CheckItem = { id: crypto.randomUUID(), position: list.length, label, done: false, done_by: null, done_at: null };
    list.push(it);
    return HttpResponse.json(it, { status: 201 });
  }),
  http.patch(`${B}/tasks/:id/checklist/:iid`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canPropose()) return problem(403, 'action_forbidden', 'You may not edit this task');
    const it = (S().checklists[params.id as string] ?? []).find((x) => x.id === params.iid);
    if (!it) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { done?: boolean };
    it.done = b.done === true;
    it.done_by = it.done ? { id: me().id, display_name: me().display_name } : null;
    it.done_at = it.done ? new Date().toISOString() : null;
    return HttpResponse.json(it);
  }),
  http.delete(`${B}/tasks/:id/checklist/:iid`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!canPropose()) return problem(403, 'action_forbidden', 'You may not edit this task');
    const list = S().checklists[params.id as string] ?? [];
    const at = list.findIndex((x) => x.id === params.iid);
    if (at < 0) return problem(404, 'not_found', 'Not found');
    list.splice(at, 1);
    list.forEach((x, n) => { x.position = n; });
    return new HttpResponse(null, { status: 204 });
  }),

  // ---------------------------------------------------------------- Q122
  http.get(`${B}/tasks/:id/delay-periods`, ({ params }) => {
    const g = guard(); if (g) return g;
    const id = params.id as string;
    return HttpResponse.json({ task_id: id, due_date: '2026-09-20', can_edit: canEdit(), can_decide: canEdit(), can_propose: canPropose(), me: me().id, parties: PARTIES,
      external_parties: [{ id: '00000000-0000-4000-8000-0000000000c1', name: 'A&T Global', type: 'te_vendor' }, { id: '00000000-0000-4000-8000-0000000000c2', name: 'Sahara Civil Works', type: 'cw_contractor' }],
      // A6: the task ending b3 is late on its planned date (a GECOL task, C1), so the list carries a suggestion
      suggestion: canPropose() && id.endsWith('b3') && !(S().periods[id] ?? []).length ? { from_date: '2026-09-21', to_date: '2026-10-02', party: 'gecol', basis: 'planned_date' } : null,
      items: S().periods[id] ?? [] });
  }),
  http.post(`${B}/tasks/:id/delay-periods`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canPropose()) return problem(403, 'action_forbidden', 'L1 or L2 of the task proposes periods');
    const id = params.id as string;
    const b = (await request.json()) as { from_date?: string; to_date?: string; party?: DelayParty; reason?: string; evidence?: string | null; external_party_id?: string | null };
    if (!b.from_date || !b.to_date) return fields('/from_date', 'required');
    if (b.to_date < b.from_date) return fields('/to_date', 'before_from');
    if (!b.party || !PARTIES.includes(b.party)) return fields('/party', 'invalid');
    if (!b.reason || b.reason.trim().length < 3) return fields('/reason', 'required');
    const list = (S().periods[id] ??= []);
    if (list.some((p) => !p.voided && p.status !== 'rejected' && p.from_date <= b.to_date! && b.from_date! <= p.to_date)) return fields('/from_date', 'period_overlap');
    const p: DelayPeriod = { id: crypto.randomUUID(), task_id: id, from_date: b.from_date, to_date: b.to_date, party: b.party, external_party_id: b.external_party_id ?? null, external_party_name: null, reason: b.reason.trim(),
      created_at: new Date().toISOString(), created_by: me(), voided: false, voided_at: null, void_reason: null, voided_by: null,
      status: 'proposed', evidence: b.evidence ?? null, proposed_by: me(), decided_by: null, decided_at: null, decision_note: null, counts: false };
    list.push(p);
    return HttpResponse.json(p, { status: 201 });
  }),
  // Q182, Q184
  http.post(`${B}/tasks/:id/delay-periods/:pid/decision`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canEdit()) return problem(403, 'action_forbidden', 'L2 of the task decides periods');
    const p = (S().periods[params.id as string] ?? []).find((x) => x.id === params.pid);
    if (!p) return problem(404, 'not_found', 'Period not found');
    if (p.voided || p.status !== 'proposed') return problem(409, 'invalid_transition', 'Not waiting for a decision');
    if (p.created_by.id === me().id) return problem(403, 'self_beneficiary', 'You cannot decide a period you proposed yourself');
    const b = (await request.json()) as { decision?: string; note?: string | null; external_party_id?: string | null };
    if (b.decision === 'reject') {
      if (!b.note || b.note.trim().length < 3) return fields('/note', 'required');
      Object.assign(p, { status: 'rejected', decided_by: me(), decided_at: new Date().toISOString(), decision_note: b.note.trim(), counts: false });
    } else {
      const ext = p.external_party_id ?? b.external_party_id ?? null;
      if ((p.party === 'contractor' || p.party === 'external') && !ext) return fields('/external_party_id', 'external_party_required');
      Object.assign(p, { status: 'approved', decided_by: me(), decided_at: new Date().toISOString(), decision_note: b.note?.trim() || null, external_party_id: ext,
        external_party_name: ext === '00000000-0000-4000-8000-0000000000c1' ? 'A&T Global' : ext ? 'Sahara Civil Works' : null, counts: true });
    }
    return HttpResponse.json(p);
  }),
  http.post(`${B}/tasks/:id/delay-periods/:pid/void`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const p = (S().periods[params.id as string] ?? []).find((x) => x.id === params.pid);
    if (!p) return problem(404, 'not_found', 'Period not found');
    if (!canEdit() && !(p.status === 'proposed' && p.created_by.id === me().id)) return problem(403, 'action_forbidden', 'Only the reviewer of the task voids periods');
    const b = (await request.json()) as { reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return fields('/reason', 'required');
    if (p.voided) return problem(409, 'invalid_transition', 'Voided already');
    Object.assign(p, { voided: true, voided_at: new Date().toISOString(), void_reason: b.reason.trim(), voided_by: me() });
    return HttpResponse.json(p);
  }),
  ...widgetHandlers,
];
