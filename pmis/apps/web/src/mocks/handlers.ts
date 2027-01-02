import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { Problem } from '@/api/types';
import { uid } from './ids';
import { ACCOUNTS, STAFF, approvalsFor, canAct, cred, db, meBody, save, sessionBody, skipPath, stepUpValid, tfLabel, timingFilter, toApproval, toDetail, toSummary, viewer, type MockTask } from './db';
import { touch } from './sites';
import type { AdvancedSettings, PackRun, ReportCompare, ReportCustomSettings, ReportDesign, ReportDesignInput, ReportLibrary, ReportPack, ReportRun } from '@/api/reports';

const B = API_BASE;
const pending = new Map<string, string | null>(); // OIDC state -> matched registry email, kept server-side only

export const problem = (status: number, code: string, title: string, extra: Partial<Problem> = {}) =>
  new HttpResponse(JSON.stringify({ type: `https://pmis.aljeel.internal/problems/${code}`, title, status, code, request_id: 'mock', ...extra }), {
    status, headers: { 'Content-Type': 'application/problem+json' },
  });
export const page = <T,>(items: T[]) => HttpResponse.json({ items, page: { limit: 50, next_cursor: null, total: items.length } });
export const guard = () => {
  const v = viewer();
  if (!v) return problem(401, 'unauthenticated', 'Sign in required');
  if (cred(db().session!.account)?.must_change && db().session!.method === 'local') return problem(403, 'password_change_required', 'Change your temporary password first');
  if (v.status !== 'active') return problem(403, 'pending_assignment', 'Your account waits for an assignment');
  return null;
};
export const stepUp = () => db().session?.method === 'local'
  ? problem(401, 'step_up_required', 'Re-authentication required', { step_up_method: tfLabel(cred(db().session!.account)) === 'on' ? 'password_totp' : 'password' })
  : problem(401, 'step_up_required', 'Re-authentication required', { step_up_url: '/mock-m365/step-up?return_to=%2Fstep-up-done', step_up_method: 'm365' });

export function ifMatch(req: Request, t: MockTask) {
  const h = req.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === t.version ? null : problem(412, 'precondition_failed', 'The task changed; reload and retry');
}
export const find = (id: string) => db().tasks.find((t) => t.id === id) ?? db().extra.find((t) => t.id === id) ?? touch(id);

export function transition(t: MockTask, op: 'pass' | 'approve' | 'reject', note?: string) {
  if (op === 'pass') { t.state = 'in_approval'; t.level_kind = 'approve'; t.current_level = 3; }
  else if (op === 'approve') { t.state = 'approved'; t.actual_date = t.actual_date ?? '2026-10-25'; }
  else if (t.level_kind === 'approve') { t.state = 'in_review'; t.level_kind = 'review'; t.current_level = 2; t.return_count = (t.return_count ?? 0) + 1; t.last_return_note = note; }
  else { t.state = 'entry'; t.current_level = 1; t.return_count = (t.return_count ?? 0) + 1; t.last_return_note = note; }
  t.version += 1;
}

/** Appends a workflow step to a generated task (history) and a rejection note to its comments. */
export function recordStep(t: MockTask, action: string, note?: string, skipped: number[] = []) {
  const v = viewer()!, who = { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id ?? undefined };
  const at = new Date().toISOString();
  t.steps = [...(t.steps ?? []),
    { id: crypto.randomUUID(), level: t.current_level ?? 1, action: action as 'submit', acted_by: who, note: note ?? null, created_at: at, self_approval: t.state === 'approved' && skipped.length > 1 },
    ...skipped.map((l) => ({ id: crypto.randomUUID(), level: l, action: 'auto_skip' as const, acted_by: who, note: `Level ${l} skipped: same person`, created_at: at }))];
  if (action === 'reject') t.comments = [...(t.comments ?? []), { id: crypto.randomUUID(), author: who, body: note ?? '', is_rejection_note: true, created_at: at }];
}

/** W8 (0.15.64): the search of the task lists: one token = contains on site and task; a pasted list = each Site ID exactly, ignoring case. */
function siteSearch(u: URLSearchParams): Response | { keep: (t: { site_code?: string | null; name_en?: string; task_code?: string }) => boolean; search?: { pasted: number; found: number; not_found: string[] } } {
  const tokens = [...new Set((u.get('q') ?? '').split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean))];
  if (tokens.length > 1000) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/q', code: 'too_many_codes' }] });
  if (tokens.length > 1) {
    const known = new Set(db().tasks.map((x) => (x.site_code ?? '').toUpperCase()));
    return { keep: (x) => tokens.includes((x.site_code ?? '').toUpperCase()), search: { pasted: tokens.length, found: tokens.filter((c) => known.has(c)).length, not_found: tokens.filter((c) => !known.has(c)) } };
  }
  const one = (u.get('q') ?? '').trim().toLowerCase();
  return { keep: (x) => !one || `${x.site_code ?? ''} ${x.name_en ?? ''} ${x.task_code ?? ''}`.toLowerCase().includes(one) };
}
/** A page with the counts of W8 item 6: total = the screen's rows, filtered = the rows after the filters and the search. */
const counted = <T,>(all: T[], items: T[], search?: { pasted: number; found: number; not_found: string[] }) =>
  HttpResponse.json({ items, page: { limit: 200, next_cursor: null, total: items.length }, counts: { total: all.length, filtered: items.length }, ...(search ? { search } : {}) });

export const handlers = [
  // ---- auth: identical response whether or not the identifier matches; registry email never derived or exposed.
  http.get(`${B}/auth/login`, ({ request }) => {
    const id = (new URL(request.url).searchParams.get('identifier') ?? '').trim();
    const row = STAFF.find((s) => s.employee_id === id || s.email === id.toLowerCase() || s.phone.replace(/\s/g, '') === id.replace(/\s/g, ''));
    const state = crypto.randomUUID();
    pending.set(state, row?.email ?? null);
    const loc = new URLSearchParams({ state });
    if (id.includes('@')) loc.set('login_hint', id); // only what the user typed themselves
    return new HttpResponse(null, { status: 302, headers: { Location: `/mock-m365?${loc}` } });
  }),
  http.get(`${B}/auth/session`, () => {
    const body = sessionBody();
    return body.authenticated ? HttpResponse.json(body) : problem(401, 'unauthenticated', 'Sign in required');
  }),
  http.post(`${B}/__mock/signin`, async ({ request }) => {
    const { account, state } = (await request.json()) as { account: string; state?: string };
    const a = ACCOUNTS[account];
    if (!a) return problem(422, 'validation_failed', 'Unknown mock account');
    const matched = state ? pending.get(state) : null;
    if (matched && matched !== a.email) return problem(401, 'unauthenticated', 'Signed in account does not match the registry row');
    db().session = { account, linked: a.employee_id !== null || account === 'guest', stepupAt: null, method: 'm365' }; // a guest has no employee ID and never links one (0872)
    save();
    return HttpResponse.json(sessionBody());
  }),
  http.post(`${B}/__mock/step-up`, () => {
    if (db().session) { db().session!.stepupAt = Date.now(); save(); }
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/auth/logout`, () => { db().session = null; save(); return new HttpResponse(null, { status: 204 }); }),
  http.post(`${B}/auth/employee-id`, async ({ request }) => {
    if (!viewer()) return problem(401, 'unauthenticated', 'Sign in required');
    const { employee_id } = (await request.json()) as { employee_id: string };
    if (!/^[0-9]{4}$/.test(employee_id ?? '') || !STAFF.some((s) => s.employee_id === employee_id))
      return problem(422, 'validation_failed', 'Employee ID not found in the staff registry', { errors: [{ path: '/employee_id', code: 'not_in_registry' }] });
    if (Object.values(ACCOUNTS).some((a) => a.employee_id === employee_id)) return problem(409, 'duplicate', 'This employee ID is already linked to another account');
    Object.assign(db().session!, { linked: true, employee_id });
    const au = db().admin.users.find((u) => u.employee_id === employee_id);
    if (au) au.status = 'pending_assignment'; // a newly linked account waits for an assignment
    save();
    return HttpResponse.json(sessionBody());
  }),
  http.post(`${B}/me/notify-admins`, () => new HttpResponse(null, { status: 202 })),

  // ---- me
  http.get(`${B}/me`, () => (viewer() ? HttpResponse.json(meBody()) : problem(401, 'unauthenticated', 'Sign in required'))),
  // Connect Mobile role interface (decision 557): off by default in the mocks, so the legacy shell renders.
  http.get(`${B}/connect-mobile/interface`, () => (viewer()
    ? HttpResponse.json({ enabled: false, kill_switch: false, interfaces: {}, employee: {}, connect: {}, notifications: { pushEnabled: false }, offline: { enabled: true }, attendance: { enabled: false } })
    : problem(401, 'unauthenticated', 'Sign in required'))),
  http.patch(`${B}/me/preferences`, async ({ request }) => {
    if (!viewer()) return problem(401, 'unauthenticated', 'Sign in required');
    const me = meBody();
    return HttpResponse.json({ ...me, user: { ...me.user, ...(await request.json() as object) } });
  }),
  http.get(`${B}/me/tasks`, ({ request }) => {
    const g = guard(); if (g) return g;
    const v = viewer()!;
    const u = new URL(request.url).searchParams, bucket = u.get('bucket');
    const keep = timingFilter(u); // F2 (0.15.30): sla_colour and stale
    const s = siteSearch(u); if (s instanceof Response) return s;
    const all = bucket === 'late' ? (v.key === 'pm' ? db().extra.filter((t) => t.sla?.colour === 'red').map(toSummary) : [])
      : bucket === 'do_now' ? approvalsFor().map(toSummary)
      : bucket === 'pool' ? db().tasks.filter((t) => t.claim_pool && !t.claimed_by && canAct(t.level_kind)).map(toSummary)
      : db().tasks.filter((t) => (t.state === 'in_review' || t.state === 'in_approval') && t.submitted_by === v.employee_id && !canAct(t.level_kind)).map(toSummary);
    return counted(all, all.filter(keep).filter((x) => s.keep(x)), s.search);
  }),

  http.get(`${B}/me/menu-counts`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ approvals: approvalsFor().length, my_work: approvalsFor().length });
  }),

  // 0.15.850 (N-076): the counts of the "My day" strip (ui.features section my_day drives enabled and the change window)
  http.get(`${B}/me/day`, () => {
    const g = guard(); if (g) return g;
    const v = viewer()!;
    const md = (db().cfg.uiFeatures?.sections as Record<string, { enabled?: boolean; change_days?: number }> | undefined)?.my_day ?? {};
    const late = v.key === 'pm' ? db().extra.filter((t) => t.sla?.colour === 'red').length : 0;
    return HttpResponse.json({ enabled: md.enabled !== false, late, due_today: 0, awaiting_my_approval: approvalsFor().length, followed_changed: 0, change_days: md.change_days ?? 3 });
  }),

  // ---- approvals
  http.get(`${B}/approvals`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams;
    const tab = u.get('tab') ?? 'all';
    const keep = timingFilter(u); // F2 (0.15.30): sla_colour and stale
    const s = siteSearch(u); if (s instanceof Response) return s;
    const all = approvalsFor().map(toApproval);
    const items = all.filter((a) => (tab === 'all' || a.level_kind === tab) && s.keep(a.task));
    return counted(all, items.filter((a) => keep(a.task)), s.search);
  }),
  http.post(`${B}/approvals/bulk`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const { action, items } = (await request.json()) as { action: 'pass' | 'approve'; items: { id: string; version: number }[] };
    if (action === 'approve' && !stepUpValid()) return stepUp();
    const out = { bulk_action_id: crypto.randomUUID(), done: [] as { id: string }[], skipped: [] as object[], failed: [] as object[] };
    for (const it of items) {
      const t = find(it.id);
      if (!t) out.failed.push({ ref: it.id, code: 'not_found' });
      else if (t.version !== it.version) out.failed.push({ ref: it.id, code: 'precondition_failed', message: 'Changed by someone else' });
      else if (t.level_kind !== (action === 'pass' ? 'review' : 'approve') || !canAct(t.level_kind)) out.skipped.push({ ref: it.id, code: 'invalid_transition' });
      else { transition(t, action === 'pass' ? 'pass' : 'approve'); out.done.push({ id: t.id }); }
    }
    save();
    return HttpResponse.json(out);
  }),

  // ---- tasks
  http.get(`${B}/tasks/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const t = find(params.id as string);
    return t ? HttpResponse.json(toDetail(t), { headers: { ETag: `"${t.version}"` } }) : problem(404, 'not_found', 'Task not found');
  }),
  ...(['review', 'approve', 'reject'] as const).map((op) =>
    http.post(`${B}/tasks/:id/${op}`, async ({ params, request }) => {
      const g = guard(); if (g) return g;
      const t = find(params.id as string);
      if (!t) return problem(404, 'not_found', 'Task not found');
      const bad = ifMatch(request, t); if (bad) return bad;
      const body = (await request.json().catch(() => ({}))) as { note?: string };
      if (op === 'reject' && !body.note?.trim()) return problem(422, 'note_required', 'A rejection needs a note', { errors: [{ path: '/note', code: 'required' }] });
      if (t.state !== 'in_review' && t.state !== 'in_approval') return problem(409, 'invalid_transition', 'Task is not waiting for review');
      if (!canAct(t.level_kind) || (op === 'review' && t.level_kind !== 'review') || (op === 'approve' && t.level_kind !== 'approve')) return problem(403, 'not_eligible_holder', 'You do not hold this level');
      if (t.claimed_by && t.claimed_by.id !== uid(viewer()!.employee_id ?? '9999')) return problem(409, 'already_claimed', 'Another holder has claimed this level', { claimed_by: t.claimed_by } as never);
      // An acceptance (PAC) cannot be approved while snags are open on the site (owner decision 2026-10-29); the mock reads the site's open_snags count (i % 4).
      if (op === 'approve' && t.gen && ['B13', 'D16'].includes(t.task_code) && Number(t.site_id.slice(-12)) > 0 && (Number(t.site_id.slice(-12)) - 1) % 4 > 0) return problem(422, 'open_snags', 'Snags are still open');
      if (op === 'approve' && !stepUpValid()) return stepUp();
      const sp = t.gen && op === 'review' ? skipPath(t, viewer()!.employee_id, t.current_level ?? 2) : null;
      if (sp?.final && !stepUpValid()) return stepUp();
      // B6: after an auto-skip a rejection returns to the person who acted on the previous level, i.e. entry.
      const skippedPrev = t.gen && op === 'reject' && !!t.steps?.some((x) => x.action === 'auto_skip' && x.level === (t.current_level ?? 2) - 1);
      transition(t, sp?.final ? 'approve' : op === 'review' ? 'pass' : op, body.note);
      if (skippedPrev) { t.state = 'entry'; t.current_level = 1; }
      t.claimed_by = undefined;
      if (t.gen) recordStep(t, op === 'review' && sp?.final ? 'approve' : op, body.note, sp?.skipped);
      save();
      return HttpResponse.json({ task: toDetail(t), step_ids: [] }, { headers: { ETag: `"${t.version}"` } });
    })),

  // ---- registry hover card (phone hidden for 1104 to exercise "Not visible to you")
  http.get(`${B}/staff-registry/:id`, ({ params }) => {
    if (!viewer()) return problem(401, 'unauthenticated', 'Sign in required');
    const s = STAFF.find((x) => x.employee_id === params.id);
    if (!s) return problem(404, 'not_found', 'Not in the registry');
    const vis = db().cfg.visibility.fields, admin = viewer()?.key === 'pm';
    const hidden = [...new Set([...(s.employee_id === '1104' ? ['phone'] : []), ...(db().cfg.hidden[s.employee_id] ?? []), ...(['email', 'phone'] as const).filter((f) => !vis[f].default_visible && !admin)])] as ('phone' | 'email')[];
    return HttpResponse.json({
      employee_id: s.employee_id, name_en: s.name_en, name_ar: s.name_ar, position: s.position, team: s.team, region: s.region,
      status: s.status === 'active' ? 'active' : 'inactive', email: hidden.includes('email') ? null : s.email, phone: hidden.includes('phone') ? null : s.phone, hidden_fields: hidden, version: 1,
    });
  }),

  // notifications: handlers.x.ts (phase 4b)
];

// Report Center handlers (contract 0.15.10810), folded here so the mocks file count only shrinks.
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
  // R1-8 (0.15.10140): role visibility + PMO-type depth + single-engine reconciliation
  http.get(`${B}/reports/visibility`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ pmo_type: { type: 'controlling', max_drill_depth: 3, show_variances: true, show_audit: false, allow_record_drill: true, compliance_mandatory: false, direct_management: false }, memberships: [], role_depth: { executive: { domains: [], max_drill_depth: 1, show_variances: true, show_audit: false, allow_record_drill: false }, pmo: { domains: [], max_drill_depth: 3, show_variances: true, show_audit: true, allow_record_drill: true }, delivery: { domains: [], max_drill_depth: 2, show_variances: false, show_audit: false, allow_record_drill: true } }, viewer_regions: null }); }),
  http.get(`${B}/reports/visibility/depth`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ type: 'controlling', max_drill_depth: 3, show_variances: true, show_audit: false, allow_record_drill: true, compliance_mandatory: false, direct_management: false }); }),
  http.get(`${B}/reports/visibility/reconciliation`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/reports/visibility/reconciliation/runs`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ status: 'ok', checked_at: '2026-12-22T00:00:00Z', missing_metric: [], unregistered_metric: [], stale: 0 }); }),
  http.post(`${B}/reports/visibility/reconciliation/register`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ registered: true }); }),
  http.put(`${B}/reports/visibility/roles/:level`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ saved: true }); }),
  http.post(`${B}/reports/visibility/members`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ saved: true }); }),
  http.get(`${B}/reports/visibility/metrics/:key/value`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ value: null }); }),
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

// MSW handler of GET /me/pending-decisions (contract 0.15.4385): administrators (pm) see the admin kinds, everyone else sees none, like the real API. Folded into this file so the mocks file count does not grow past its baseline.
const PENDING_DECISION_ROWS = [
  { kind: 'access_request', ref: '00000000-0000-4000-8000-0000000007a1', title: 'sites / procurement', requester_id: null as string | null, requester_name: 'Sami Nuri', requested_at: '2026-11-30T08:00:00.000Z', door: '/admin/profiles' },
  { kind: 'email_change', ref: '00000000-0000-4000-8000-0000000007a2', title: 'new.address@example.com', requester_id: null as string | null, requester_name: 'Wael Saadi', requested_at: '2026-12-01T08:00:00.000Z', door: '/admin/users' },
  { kind: 'site_draft', ref: '00000000-0000-4000-8000-0000000007a3', title: 'TRP0001', requester_id: null as string | null, requester_name: 'Sami Nuri', requested_at: '2026-12-02T08:00:00.000Z', door: '/sites/new/00000000-0000-4000-8000-0000000007a3' },
];

export const pendingDecisionsHandlers = [
  http.get(`${B}/me/pending-decisions`, ({ request }) => {
    const g = guard(); if (g) return g;
    const kinds = (new URL(request.url).searchParams.get('kind') ?? '').split(',').filter(Boolean);
    const admin = viewer()?.key === 'pm';
    const items = admin ? PENDING_DECISION_ROWS.filter((r) => kinds.length === 0 || kinds.includes(r.kind)) : [];
    const counts: Record<string, number> = {};
    for (const i of items) counts[i.kind] = (counts[i.kind] ?? 0) + 1;
    return HttpResponse.json({ items, counts, unavailable: admin && kinds.includes('data_reset') ? ['data_reset'] : [] });
  }),
];

/** Report AI mock handlers (contract 0.15.1670): in this file so the mocks file count only shrinks. */
export const reportAiHandlers = [
  http.post(`${B}/reports/ai/ask`, async ({ request }) => { const g = guard(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { question?: string };
    if ((b.question ?? '').includes('صحح الرقم')) return HttpResponse.json({ text: 'هل تقصد تصحيح عرض التقرير/صيغته أم اقتراح تصحيح البيانات المصدر؟', sources: [], clarifications: [{ code: 'report_or_data', question_en: 'Report or data?', question_ar: 'التقرير أم البيانات؟', options: [] }], definition: { report_key: 'site_portfolio' }, changes: [] });
    return HttpResponse.json({ output_id: '00000000-0000-4000-8000-000000000021', ai_call_id: null, text: 'إجمالي السجلات 1 [c1] كما في لحظة الاستشهاد.', sources: [{ entity: 'report', id: 'site_portfolio', display: 'Site portfolio' }], definition: { report_key: 'site_portfolio' }, changes: [], clarifications: [], preview: { narrative: 'إجمالي السجلات 1 [c1] كما في لحظة الاستشهاد.', citations: [{ id: 'c1', value: 1, label_en: 'Total records', label_ar: 'إجمالي السجلات', source: 'site_portfolio', as_of: new Date().toISOString(), formula: 'count(records)' }], plan: { intent: 'Read site_portfolio', query_id: 'q_mock', plan_hash: 'mock' }, mobile: { columns: [{ code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع' }], rows: [{ site_code: 'T-101' }] } } }); }),
  http.post(`${B}/reports/ai/conversations`, async ({ request }) => { const g = guard(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { report_key?: string; message?: string };
    return HttpResponse.json({ id: '00000000-0000-4000-8000-000000000022', status: 'ready', turn_count: b.message ? 1 : 0,
      definition: { report_key: b.report_key ?? 'site_portfolio', title_en: 'Site portfolio', title_ar: 'محفظة المواقع', kind: 'draft', columns: [], filters: [], group_by: 'state', aggregations: [], format: { view: 'grouped', decimals: 2, conditional: false, currency: '' }, limit: 500, period: {}, scope: {}, parameters: {} },
      changes: [], clarifications: [], definition_diff: [],
      preview: { narrative: 'إجمالي السجلات 1 [c1] كما في لحظة الاستشهاد.', citations: [{ id: 'c1', value: 1, label_en: 'Total records', label_ar: 'إجمالي السجلات', source: b.report_key ?? 'site_portfolio', as_of: new Date().toISOString(), formula: 'count(records)' }], plan: { intent: 'Read report', query_id: 'q_mock', plan_hash: 'mock' }, mobile: { columns: [{ code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع' }], rows: [{ site_code: 'T-101' }] } } }); }),
  http.get(`${B}/reports/ai/conversations`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.get(`${B}/reports/ai/conversations/:id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: String(params.id), definition: { report_key: 'site_portfolio' }, turns: [] }); }),
  http.post(`${B}/reports/ai/conversations/:id/turns`, async ({ params, request }) => { const g = guard(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { message?: string };
    const clarify = (b.message ?? '').includes('صحح الرقم');
    return HttpResponse.json({ id: String(params.id), status: clarify ? 'clarifying' : 'ready', turn_count: 2,
      definition: { report_key: 'issues_overview', title_en: 'Issues overview', title_ar: 'نظرة عامة على المشاكل', kind: 'draft', columns: ['site_code'], filters: [], group_by: 'state', aggregations: [], format: { view: 'chart', decimals: 2, conditional: true, currency: '' }, limit: 10, period: {}, scope: {}, parameters: {} },
      changes: clarify ? [] : ['group_by:state'], definition_diff: clarify ? [] : [{ path: '/group_by', before: 'region', after: 'state' }],
      clarifications: clarify ? [{ code: 'report_or_data', question_en: 'Report display/formula or source data?', question_ar: 'عرض التقرير/الصيغة أم البيانات المصدر؟', options: [{ value: 'report', label_en: 'Report', label_ar: 'التقرير', effect_en: 'Definition only', effect_ar: 'التعريف فقط' }, { value: 'data', label_en: 'Data proposal', label_ar: 'اقتراح بيانات', effect_en: 'Proposal only', effect_ar: 'مقترح فقط' }] }] : [],
      preview: clarify ? null : { narrative: 'إجمالي السجلات 1 [c1] كما في لحظة الاستشهاد.', citations: [{ id: 'c1', value: 1, label_en: 'Total records', label_ar: 'إجمالي السجلات', source: 'issues_overview', as_of: new Date().toISOString(), formula: 'count(records)' }], plan: { intent: 'Read issues_overview grouped by state', query_id: 'q_mock2', plan_hash: 'mock2' }, mobile: { columns: [{ code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع' }], rows: [{ site_code: 'T-101' }] } } }); }),
  http.post(`${B}/reports/ai/conversations/:id/save`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ conversation: { id: String(params.id), status: 'saved' }, saved: { id: '00000000-0000-4000-8000-000000000023', version: 1 } }); }),
  http.delete(`${B}/reports/ai/conversations/:id`, () => { const g = guard(); if (g) return g; return new HttpResponse(null, { status: 204 }); }),
  http.post(`${B}/reports/ai/summary`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ output_id: '00000000-0000-4000-8000-000000000024', text: 'No metric figures were available for this report.', sources: [], citations: [], status: 'draft', grounding: 'report_definition_only' }); }),
  http.post(`${B}/reports/ai/variance`, () => { const g = guard(); if (g) return g; return problem(404, 'not_found', 'Metric not available'); }),
  http.post(`${B}/reports/ai/anomaly-scan`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ status: 'no_bands', checked: 0, anomalies: [] }); }),
  http.get(`${B}/reports/ai/anomalies`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/reports/ai/anomalies/:id/acknowledge`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: String(params.id), status: 'acknowledged' }); }),
  http.post(`${B}/reports/ai/anomalies/:id/dismiss`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: String(params.id), status: 'dismissed' }); }),
  http.get(`${B}/reports/ai/outputs`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.get(`${B}/reports/ai/outputs/:id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: String(params.id), feature: 'report_summary', status: 'draft' }); }),
  http.post(`${B}/reports/ai/outputs/:id/confirm`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: String(params.id), status: 'confirmed' }); }),
  http.post(`${B}/reports/ai/outputs/:id/send`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: String(params.id), status: 'sent' }); }),
  http.post(`${B}/reports/ai/outputs/:id/discard`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: String(params.id), status: 'discarded' }); }),
  http.get(`${B}/reports/ai/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ kill_switch: false, require_confirmation: true, summary_max_chars: 4000, anomaly_bands: {}, version: 1, can_edit: false }); }),
  http.put(`${B}/reports/ai/settings`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as Record<string, unknown>; return HttpResponse.json({ ...b, version: 2 }); }),

];
