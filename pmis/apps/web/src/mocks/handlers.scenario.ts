import { uid } from './ids';
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { GateEvent, ScenarioRule, SiteApplicability, SlaE2eBound, SlaMasterColumn } from '@/api/scenario';
import { db, stepUpValid } from './db';
import { guard, problem, stepUp } from './handlers';
import { gridOf, siteIndex, siteMeta, SITE_COUNT, TODAY } from './sites';

/**
 * Contract 0.12.0 (P1, migration 0052): scenario applicability, scope exceptions, the gate history, the scenario rules and the SLA sheet columns.
 * The rules follow the seed of the migration: A1, A3 and the Site RFI are N/A for Hot / Cold Swap, D-1 is not measured there. Every third Swap site
 * has GECOL = Yes in the mock, so it shows the Q3 conflict until a scope exception is approved.
 */
const B = API_BASE;
// LS-6 (0.15.1093): the Settings-managed scope flag list
const SCOPE_COLS = ['scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber', 'scope_te_full', 'scope_te_ip_router_only'];
const SYS_DEF: Record<string, string[]> = { cw: ['scope_tower_erection', 'scope_site_adaption'], tower: ['scope_tower_erection'], adaption_only: ['scope_site_adaption'], gecol: ['scope_gecol_power'], hlc: ['scope_hlc_fiber'], rfi: ['scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber'], te: ['scope_te_full', 'scope_te_ip_router_only'], hub_terminal: [] };
type ScopeFlagRow = { code: string; label_en: string; label_ar: string | null; is_system: boolean; expr_cols: string[]; is_active: boolean };
const scopeFlags: ScopeFlagRow[] = [
  ['cw', 'CW works', 'الأعمال المدنية'], ['tower', 'Tower erection', 'نصب البرج'], ['adaption_only', 'Site adaption only', 'تأهيل الموقع فقط'], ['gecol', 'GECOL power', 'كهرباء الشركة العامة'],
  ['hlc', 'HLC fiber', 'ألياف HLC'], ['rfi', 'Any site work (RFI)', 'أي عمل بالموقع (RFI)'], ['te', 'TE works', 'أعمال الاتصالات'], ['hub_terminal', 'HUB or Terminal site', 'موقع HUB أو Terminal'],
].map(([code, label_en, label_ar]) => ({ code, label_en, label_ar, is_system: true, expr_cols: SYS_DEF[code], is_active: true }));
let scopeFlagsVersion = 1;
const sfJson = () => ({ flags: scopeFlags, site_columns: SCOPE_COLS, version: scopeFlagsVersion, can_edit: true });

const SWAP = new Set(['hot_swap', 'cold_swap']);
const RULES: ScenarioRule[] = [
  ...(['hot_swap', 'cold_swap'] as const).flatMap((sc) => [
    { task_code: 'A1', scenario: sc, rule: 'na' as const, flag_expr: null, reason: 'Q15: same site, no search' },
    { task_code: 'A3', scenario: sc, rule: 'na' as const, flag_expr: null, reason: 'Q15: same site, no new acquisition' },
    { task_code: 'MS4', scenario: sc, rule: 'na' as const, flag_expr: null, reason: 'Q3: Site RFI is N/A for Swap by scenario' },
    { task_code: 'D1', scenario: sc, rule: 'sla_not_measured' as const, flag_expr: null, reason: 'Q2: D-1 is not measured for Swap' },
  ]),
  { task_code: 'MS4', scenario: null, rule: 'flag', flag_expr: 'rfi', reason: 'Site RFI applies when any of AA:AD is Yes (Master BQ)' },
];
let rulesVersion = 1;
// D40 (migration 5080): the three fixed end-to-end CW bounds
const E2E_SEED: SlaE2eBound[] = [
  { sla_code: 'E2E-B1', name_en: 'End to end CW, site adaption only', from_to: 'PR / PO-WO date to CW PAC', applies_when: 'Site adaption only', min_working_days: 11, max_working_days: 23 },
  { sla_code: 'E2E-B2', name_en: 'End to end CW, tower on a rooftop', from_to: 'PR / PO-WO date to CW PAC', applies_when: 'Tower, RT', min_working_days: 22, max_working_days: 38 },
  { sla_code: 'E2E-B3', name_en: 'End to end CW, tower on the ground', from_to: 'PR / PO-WO date to CW PAC', applies_when: 'Tower, GF', min_working_days: 38, max_working_days: 62 },
];
let e2e: SlaE2eBound[] = E2E_SEED.map((x) => ({ ...x }));
let e2eVersion = 1;
export const resetSlaE2eBounds = () => { e2e = E2E_SEED.map((x) => ({ ...x })); e2eVersion = 1; };
let excSeq = 0;
const excId = () => `5c000000-0000-4000-8000-${String(++excSeq).padStart(12, '0')}`;
type Exc = SiteApplicability['exceptions'][number];
const exceptions: Record<string, Exc[]> = {};
const gecolYes = (i: number) => SWAP.has(siteMeta(i).scenario) && i % 3 === 0;
const me = () => ({ id: db().session?.account ?? 'u', display_name: 'You', employee_id: null });

function applicability(i: number): SiteApplicability {
  const m = siteMeta(i);
  const grid = gridOf(i).stages.flatMap((s) => s.tasks);
  // the mock workflow has no Site RFI task: a locked MS4 row stands for it, so the Q3 decision has a row
  const tasks = grid.some((t) => t.task_code === 'MS4') ? grid : [...grid, { id: `${m.id.slice(0, -4)}ms04`, task_code: 'MS4', state: 'locked' as const }];
  const exc = (exceptions[m.id] ?? []).filter((e) => !e.revoked_at);
  const swap = SWAP.has(m.scenario);
  const rfiExc = exc.some((e) => e.task_code === 'MS4');
  const rfi = rfiExc || !swap;
  const master = gecolYes(i) || !swap;
  return {
    site_id: m.id, delivery_scenario: m.scenario,
    rfi: { applies: rfi, master_rfi: master, differs: rfi !== master },
    conflicts: swap && gecolYes(i) && !rfiExc ? [{ task_code: 'MS4', scenario: m.scenario, flag_expr: 'rfi', message: 'The scenario makes MS4 N/A, but the scope flags say the work exists.' }] : [],
    tasks: tasks.map((t) => {
      const byExc = exc.find((e) => e.task_code === t.task_code);
      const naByScenario = swap && ['A1', 'A3', 'MS4'].includes(t.task_code);
      const applies = byExc ? true : naByScenario ? false : null;
      return {
        task_id: t.id, task_code: t.task_code, state: t.state, applies, sla_measured: !(swap && t.task_code === 'D1'),
        source: byExc ? 'exception' : naByScenario ? 'scenario' : 'none', reason: null, exception_id: byExc?.id ?? null,
        would_change: applies === false && ['locked', 'open', 'entry'].includes(t.state) ? 'na' : null,
      };
    }),
    exceptions: exceptions[m.id] ?? [],
  };
}

const COLUMNS: SlaMasterColumn[] = ['A-1', 'A-3', 'B-2', 'B-3', 'B-4', 'B-5', 'B-6', 'B-7', 'B-8', 'B-9', 'B-10a', 'B-10b', 'B-11', 'B-13', 'B-15', 'C-2', 'C-4', 'RFI', 'E2E-B1', 'E2E-B2', 'E2E-B3',
  'D-1', 'D-2', 'D-3', 'D-4', 'D-5', 'D-6', 'D-7', 'D-8', 'D-9', 'D-10', 'D-11', 'D-12', 'D-13', 'D-14', 'D-15', 'D-16', 'D-17', 'E2E-D1', 'E2E-D2', 'S-1', 'S-2', 'S-3', 'S-4', 'S-5']
  .map((code, k) => ({
    seq: k + 1, master_column: k < 23 ? String.fromCharCode(68 + k) : `A${String.fromCharCode(65 + k - 23)}`, sla_code: code, name_en: code, from_to: '', applies_when: '',
    task_code: code.startsWith('B-10') ? 'B10' : code === 'RFI' ? 'MS4' : /^E2E-B|^S-3|^S-4/.test(code) ? null : code.replace('-', '').replace(/^A3$/, 'A2'),
    flag_condition: code === 'B-10a' ? 'rt_or_gf=RT' : code === 'B-10b' ? 'rt_or_gf=GF' : null, inherited: code === 'B-6', note: null,
  }));

const site = (id: string) => { const i = siteIndex(id); return i >= 0 && i < SITE_COUNT ? i : -1; };
const reasonOk = (b: { reason?: unknown }) => typeof b.reason === 'string' && b.reason.trim().length >= 3;
const noReason = () => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });

const plannedDone = new Set<number>();
export const scenarioHandlers = [
  // A4 (contract 0.15.463): proposals computed from the predecessors; two synthetic tasks per site
  http.get(`${B}/sites/:id/planned-dates`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = site(params.id as string);
    if (i < 0) return problem(404, 'not_found', 'Site not found');
    const items = plannedDone.has(i) ? [] : [
      { task_id: uid(`plan-${i}-a`), task_code: 'B2', name_en: 'Site survey report', name_ar: 'تقرير مسح الموقع', state: 'open', planned_date: '2026-11-10', proposed_date: '2026-11-14', slip_days: 4, reason: null, basis_task_code: 'B1', basis_kind: 'actual', working_days: 2 },
      { task_id: uid(`plan-${i}-b`), task_code: 'B3', name_en: 'Design approval', name_ar: 'اعتماد التصميم', state: 'open', planned_date: null, proposed_date: '2026-11-18', slip_days: null, reason: null, basis_task_code: 'B2', basis_kind: 'proposed', working_days: 2 },
    ];
    return HttpResponse.json({ rules: { enabled: true, basis: 'max', cascade: true, version: 0, updated_at: null, updated_by: null }, items });
  }),
  http.post(`${B}/sites/:id/planned-dates/apply`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const i = site(params.id as string);
    if (i < 0) return problem(404, 'not_found', 'Site not found');
    const b = (await request.json()) as { task_ids?: string[] };
    if (!Array.isArray(b.task_ids) || !b.task_ids.length) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/task_ids', code: 'invalid' }] });
    plannedDone.add(i);
    return HttpResponse.json({ applied: b.task_ids.length, skipped: 0 });
  }),
  http.get(`${B}/sites/:id/applicability`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = site(params.id as string);
    return i < 0 ? problem(404, 'not_found', 'Site not found') : HttpResponse.json(applicability(i));
  }),
  http.post(`${B}/sites/:id/applicability/apply`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const i = site(params.id as string);
    if (i < 0) return problem(404, 'not_found', 'Site not found');
    const b = (await request.json()) as { reason?: string };
    if (!reasonOk(b)) return noReason();
    if (!stepUpValid()) return stepUp();
    const a = applicability(i);
    if (a.conflicts.length) return problem(422, 'scope_scenario_conflict', 'The scenario and the scope flags disagree', { conflicts: a.conflicts });
    const changed = a.tasks.filter((t) => t.would_change).map((t) => ({ task_code: t.task_code, from: t.state, to: t.would_change ?? 'na', source: t.source }));
    return HttpResponse.json({ result: { site_id: a.site_id, changed, kept: [] }, applicability: a });
  }),
  http.post(`${B}/sites/:id/scope-exceptions`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const i = site(params.id as string);
    if (i < 0) return problem(404, 'not_found', 'Site not found');
    const b = (await request.json()) as { task_code?: string; reason?: string; change_request_id?: string | null };
    if (!reasonOk(b)) return noReason();
    const a = applicability(i);
    if (!a.tasks.some((t) => t.task_code === b.task_code && t.source === 'scenario')) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/task_code', code: 'not_na_by_scenario' }] });
    if (!stepUpValid()) return stepUp();
    const id = siteMeta(i).id;
    (exceptions[id] ??= []).push({ id: excId(), task_code: b.task_code!, reason: b.reason!.trim(), change_request_id: b.change_request_id ?? null, approved_by: me(), approved_at: `${TODAY}T09:00:00Z`, revoked_at: null, revoked_by: null, revoke_reason: null });
    return HttpResponse.json(applicability(i), { status: 201 });
  }),
  http.post(`${B}/sites/:id/scope-exceptions/:exceptionId/revoke`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const i = site(params.id as string);
    if (i < 0) return problem(404, 'not_found', 'Site not found');
    const e = (exceptions[siteMeta(i).id] ?? []).find((x) => x.id === params.exceptionId);
    if (!e) return problem(404, 'not_found', 'Exception not found');
    const b = (await request.json()) as { reason?: string };
    if (!reasonOk(b)) return noReason();
    if (e.revoked_at) return problem(409, 'invalid_transition', 'Already revoked');
    if (!stepUpValid()) return stepUp();
    Object.assign(e, { revoked_at: `${TODAY}T10:00:00Z`, revoked_by: me(), revoke_reason: b.reason!.trim() });
    return HttpResponse.json(applicability(i));
  }),
  http.get(`${B}/sites/:id/gate-events`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = site(params.id as string);
    if (i < 0) return problem(404, 'not_found', 'Site not found');
    const items: GateEvent[] = i % 4 === 1
      ? [{ id: '3', gate_code: 'G2', event: 'opened', status: 'open', gate_date: TODAY, previous_date: null, shifted: true, cause: [], at: `${TODAY}T09:00:00Z` },
         { id: '2', gate_code: 'G2', event: 'closed', status: 'blocked', gate_date: null, previous_date: TODAY, shifted: false, cause: [{ kind: 'suspension', ref_code: null, message: 'The site is suspended.' }], at: `${TODAY}T08:00:00Z` },
         { id: '1', gate_code: 'G2', event: 'opened', status: 'open', gate_date: TODAY, previous_date: null, shifted: false, cause: [], at: `${TODAY}T07:00:00Z` }]
      : [];
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/settings/scope-flags`, () => { const g = guard(); if (g) return g; return HttpResponse.json(sfJson(), { headers: { ETag: `W/"${scopeFlagsVersion}"` } }); }),
  http.put(`${B}/settings/scope-flags`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const im = request.headers.get('If-Match');
    if (!im) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    if (Number(im.replace(/\D/g, '')) !== scopeFlagsVersion) return problem(412, 'precondition_failed', 'The list changed since you read it.');
    const b = (await request.json()) as { reason?: string; flags?: ScopeFlagRow[] };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters.', { errors: [{ path: '/reason', code: 'required', message: 'Required.' }] });
    if (!Array.isArray(b.flags)) return problem(422, 'validation_failed', 'A list of flags.', { errors: [{ path: '/flags', code: 'invalid', message: 'A list.' }] });
    const seen = new Set<string>();
    for (const [i, f] of b.flags.entries()) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(f?.code ?? '')) return problem(422, 'validation_failed', 'A code of lower-case letters, digits and underscores.', { errors: [{ path: `/flags/${i + 1}/code`, code: 'invalid', message: 'A code.' }] });
      if (seen.has(f.code)) return problem(422, 'validation_failed', 'One entry per code.', { errors: [{ path: `/flags/${i + 1}`, code: 'duplicate', message: 'Duplicate.' }] });
      seen.add(f.code);
      const sys = scopeFlags.find((x) => x.code === f.code && x.is_system);
      if (sys && (f.expr_cols !== undefined || f.is_active !== undefined)) return problem(422, 'validation_failed', 'The code and the definition of an engine flag are fixed.', { errors: [{ path: `/flags/${i + 1}/code`, code: 'system_flag', message: 'Engine flag.' }] });
      if (!sys && (!Array.isArray(f.expr_cols) || f.expr_cols.length === 0 || f.expr_cols.some((c) => !SCOPE_COLS.includes(c)))) return problem(422, 'validation_failed', 'One to six site scope columns.', { errors: [{ path: `/flags/${i + 1}/expr_cols`, code: 'invalid', message: 'The columns.' }] });
    }
    for (const f of b.flags) {
      const row = scopeFlags.find((x) => x.code === f.code);
      if (row) { row.label_en = f.label_en.trim(); if (f.label_ar !== undefined) row.label_ar = f.label_ar?.trim() || null; if (!row.is_system) { if (f.expr_cols) row.expr_cols = [...new Set(f.expr_cols)]; if (f.is_active !== undefined) row.is_active = f.is_active; } }
      else scopeFlags.push({ code: f.code, label_en: f.label_en.trim(), label_ar: f.label_ar?.trim() || null, is_system: false, expr_cols: [...new Set(f.expr_cols)], is_active: f.is_active ?? true });
    }
    scopeFlagsVersion += 1;
    return HttpResponse.json(sfJson(), { headers: { ETag: `W/"${scopeFlagsVersion}"` } });
  }),
  http.get(`${B}/settings/scenario-rules`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ version: rulesVersion, items: RULES }, { headers: { ETag: `"${rulesVersion}"` } });
  }),
  http.put(`${B}/settings/scenario-rules`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (h.replace(/"/g, '') !== String(rulesVersion)) return problem(412, 'precondition_failed', 'Changed since you read it');
    const b = (await request.json()) as { reason?: string; rules?: ScenarioRule[] };
    if (!reasonOk(b)) return noReason();
    if (!stepUpValid()) return stepUp();
    RULES.splice(0, RULES.length, ...(b.rules ?? []));
    rulesVersion += 1;
    return HttpResponse.json({ version: rulesVersion, items: RULES }, { headers: { ETag: `"${rulesVersion}"` } });
  }),
  http.get(`${B}/settings/sla-e2e-bounds`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ version: e2eVersion, items: e2e }, { headers: { ETag: `"${e2eVersion}"` } });
  }),
  http.put(`${B}/settings/sla-e2e-bounds`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (h.replace(/"/g, '') !== String(e2eVersion)) return problem(412, 'precondition_failed', 'Changed since you read it');
    const b = (await request.json()) as { reason?: string; items?: { sla_code: string; min_working_days: number; max_working_days: number }[] };
    if (!reasonOk(b)) return noReason();
    if (!stepUpValid()) return stepUp();
    for (const i of b.items ?? []) if (i.min_working_days > i.max_working_days) return problem(422, 'min_exceeds_max', 'The minimum is above the maximum');
    e2e = e2e.map((x) => { const n = (b.items ?? []).find((i) => i.sla_code === x.sla_code); return n ? { ...x, min_working_days: n.min_working_days, max_working_days: n.max_working_days } : x; });
    e2eVersion += 1;
    return HttpResponse.json({ version: e2eVersion, items: e2e }, { headers: { ETag: `"${e2eVersion}"` } });
  }),
  http.get(`${B}/sites/:id/sla-e2e`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ site_id: String(params.id), code: null, applies: false, start_date: null, start_source: null, end_date: null, complete: false, elapsed_wd: null, min_working_days: null, max_working_days: null, colour: 'none', b5_bound_added: false });
  }),
  http.get(`${B}/settings/sla-master-columns`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: COLUMNS });
  }),
];
