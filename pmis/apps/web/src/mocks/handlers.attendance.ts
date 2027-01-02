// MSW handlers for M4 Attendance (contract 0.15.9416) and the ISDP-07 field link (9957). Synthetic only. The rules mirror migration 9416: open task at the site, accuracy floor, radius, one open punch.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { AttendanceConfig, AttendanceEntry, AttendancePmoLinkage } from '@/api/attendance';
import { guard, problem } from './handlers';

const B = API_BASE;
const DEFAULT: AttendanceConfig = { version: 0, enabled: false, clock_in_enabled: true, clock_out_enabled: true, radius_m: 50, site_radius: {}, beyond_radius: 'refuse',
  off_site_clock_enabled: false, off_site_approval: false, off_site_reason_required: true, accuracy_floor_m: 100, offline_queue_enabled: true, offline_max_age_hours: 72,
  captured_at_future_tolerance_min: 5, notifications_enabled: true, notify_approver_on_off_site: true, notify_employee_on_decision: true,
  audit_enabled: true, shift_assign: {}, holiday_clock_in: 'allow', approval_sla_hours: 48, approval_notify: true, shifts: [{ code: 'day', start: '08:00', end: '16:00', grace_min: 15 }] };
let cfg: AttendanceConfig = { ...DEFAULT };
let entries: AttendanceEntry[] = [];
const linkages = new Map<string, AttendancePmoLinkage>();
const NO_LINKAGE: AttendancePmoLinkage = { project_ref: null, plan_item_ref: null, pmo_request_ref: null, responsible_ref: null, due_date: null };
let n = 0;
/** The mock person has an open task at this synthetic site only. */
export const MOCK_ATT_SITE = { site_id: '00000000-0000-4000-8000-0000000000a1', site_code: 'ATT-001', latitude: 32.8872, longitude: 13.1913 };
/** The mock plan of the open task: inside today's dates unless a test moves it. */
export const plan: { inside: boolean; reason: 'no_plan' | 'outside_dates' } = { inside: true, reason: 'outside_dates' };
/** A test seeds a punch that waits for a decision. */
export const seedPending = (n: number): string[] => {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const now = new Date().toISOString(); const id = `00000000-0000-4000-8000-00000000d${String(i).padStart(3, '0')}`; ids.push(id);
    entries.push({ id, user_id: 'u', display_name: `Mock person ${i + 1}`, site_id: MOCK_ATT_SITE.site_id, site_code: MOCK_ATT_SITE.site_code, task_id: null, shift_code: 'day', local_date: now.slice(0, 10), in_at: now, out_at: null, raw_in_at: now, raw_out_at: null,
      in_distance_m: 400, in_radius_m: 50, in_on_site: false, in_accuracy_m: 8, out_distance_m: null, out_on_site: null, out_accuracy_m: null, approval: 'pending', adjusted: false, open: true });
  }
  return ids;
};
export const resetAttendanceMock = (): void => { cfg = { ...DEFAULT }; entries = []; linkages.clear(); n = 0; plan.inside = true; };

const dist = (aLat: number, aLon: number, bLat: number, bLon: number): number => {
  const r = (d: number): number => (d * Math.PI) / 180;
  const s = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLon - aLon) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(s)));
};
const bad = (code: string, message: string) => problem(422, 'validation_failed', message, { errors: [{ path: '/latitude', code, message }] });

export const attendanceHandlers = [
  http.get(`${B}/me/attendance`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ enabled: cfg.enabled, off_site_clock_enabled: cfg.off_site_clock_enabled, open: entries.find((e) => e.open) ?? null, recent: [...entries].reverse() }); }),
  http.get(`${B}/me/attendance/sites`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: cfg.enabled ? [{ ...MOCK_ATT_SITE, has_coords: true, radius_m: cfg.site_radius[MOCK_ATT_SITE.site_id] ?? cfg.radius_m, open_tasks: 1, can_clock: plan.inside, reason: plan.inside ? null : plan.reason, plan_start: null, plan_end: null }] : [] });
  }),
  http.post(`${B}/me/attendance/clock-in`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { site_id?: string; latitude: number; longitude: number; accuracy_m: number; reason?: string; captured_at?: string; client_action_id?: string };
    const replay = b.client_action_id ? entries.find((e) => e.in_client_action_id === b.client_action_id) : undefined;
    if (replay) return HttpResponse.json(replay, { status: 201 });
    if (!cfg.enabled || !cfg.clock_in_enabled) return problem(403, 'action_forbidden', 'Attendance is switched off.');
    if (entries.some((e) => e.open)) return problem(409, 'duplicate', 'You are clocked in already. Clock out first.');
    const elsewhere = !b.site_id;
    if (elsewhere && !cfg.off_site_clock_enabled) return bad('off_site_disabled', 'Clocking in from another place is switched off. Choose a site.');
    if (elsewhere && (!b.reason || b.reason.trim().length < 3)) return bad('reason_required', 'A reason is required to clock in from another place.');
    if (!elsewhere && b.site_id !== MOCK_ATT_SITE.site_id) return problem(403, 'action_forbidden', 'You can clock in only at a site where you have an open task.');
    if (!elsewhere && !plan.inside) return bad('outside_plan', 'No open task of yours at this site is planned for today.');
    if (b.accuracy_m > cfg.accuracy_floor_m) return bad('accuracy_too_low', 'The GPS reading is not accurate enough.');
    const radius = elsewhere ? cfg.radius_m : (cfg.site_radius[b.site_id!] ?? cfg.radius_m);
    const d = elsewhere ? null : dist(MOCK_ATT_SITE.latitude, MOCK_ATT_SITE.longitude, b.latitude, b.longitude);
    const on = d !== null && d <= radius;
    if (!elsewhere && !on && cfg.off_site_reason_required && (!b.reason || b.reason.trim().length < 3)) return bad('reason_required', 'A reason is required to clock away from the site.');
    if (!elsewhere && !on && cfg.beyond_radius === 'refuse') return bad('outside_radius', `Out of range: ${d} m from the site. Allowed: ${radius} m.`);
    const now = b.captured_at ?? new Date().toISOString();
    const e: AttendanceEntry = { id: `00000000-0000-4000-8000-00000000b${String((n += 1)).padStart(3, '0')}`, user_id: 'u', display_name: 'Mock engineer', site_id: b.site_id ?? null, site_code: elsewhere ? null : MOCK_ATT_SITE.site_code, task_id: null, shift_code: 'day',
      local_date: now.slice(0, 10), in_at: now, out_at: null, raw_in_at: now, raw_out_at: null, in_distance_m: d, in_radius_m: radius, in_on_site: on, in_accuracy_m: b.accuracy_m,
      out_distance_m: null, out_on_site: null, out_accuracy_m: null, in_reason: b.reason?.trim() ?? null, in_captured_at: b.captured_at ?? null,
      in_client_action_id: b.client_action_id ?? null, out_reason: null, out_captured_at: null, out_client_action_id: null,
      approval: elsewhere || (!on && cfg.off_site_approval) ? 'pending' : 'none', adjusted: false, open: true };
    entries.push(e);
    return HttpResponse.json(e, { status: 201 });
  }),
  http.post(`${B}/me/attendance/clock-out`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { latitude: number; longitude: number; accuracy_m: number; reason?: string; captured_at?: string; client_action_id?: string };
    const replay = b.client_action_id ? entries.find((x) => x.out_client_action_id === b.client_action_id) : undefined;
    if (replay) return HttpResponse.json(replay);
    const e = entries.find((x) => x.open);
    if (!e) return problem(404, 'not_found', 'You are not clocked in.');
    const d = e.site_id ? dist(MOCK_ATT_SITE.latitude, MOCK_ATT_SITE.longitude, b.latitude, b.longitude) : null;
    const now = b.captured_at ?? new Date().toISOString();
    Object.assign(e, { open: false, out_at: now, raw_out_at: now, out_distance_m: d, out_accuracy_m: b.accuracy_m,
      out_reason: b.reason?.trim() ?? null, out_captured_at: b.captured_at ?? null, out_client_action_id: b.client_action_id ?? null,
      out_on_site: b.accuracy_m > cfg.accuracy_floor_m ? null : d === null ? false : d <= e.in_radius_m });
    return HttpResponse.json(e);
  }),
  http.get(`${B}/admin/attendance/config`, () => { const g = guard(); if (g) return g; return HttpResponse.json(cfg, { headers: { ETag: `"${cfg.version}"` } }); }),
  http.put(`${B}/admin/attendance/config`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (request.headers.get('if-match') !== `"${cfg.version}"`) return problem(412, 'precondition_failed', 'Changed since read');
    const b = { ...((await request.json()) as Record<string, unknown>) };
    delete b.reason;
    cfg = { ...cfg, ...b, version: cfg.version + 1 } as AttendanceConfig;
    return HttpResponse.json(cfg);
  }),
  http.get(`${B}/admin/attendance/daily`, ({ request }) => {
    const g = guard(); if (g) return g;
    const date = new URL(request.url).searchParams.get('date') ?? '';
    const hol = date === '2026-12-24' ? { holiday: 'Independence Day', holiday_ar: 'عيد الاستقلال', holiday_kind: 'national' } : { holiday: null, holiday_ar: null, holiday_kind: null };
    return HttpResponse.json({ date, is_workday: !hol.holiday, ...hol, weekend: false, not_punched: Object.entries(cfg.shift_assign).filter(([, _c]) => !hol.holiday && !entries.some((e) => e.local_date === date)).map(([user_id, shift_code]) => ({ user_id, display_name: 'Mock person', shift_code })), rows: entries.filter((e) => e.local_date === date).map((e) => ({ ...e, late_min: 0 })) });
  }),
  http.get(`${B}/admin/attendance/register`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const perspective = u.searchParams.get('perspective') ?? 'pmo';
    const projectId = u.searchParams.get('project_id');
    if (perspective === 'project' && !projectId) return problem(404, 'not_found', 'The project does not exist.');
    const from = u.searchParams.get('from') ?? '1970-01-01', to = u.searchParams.get('to') ?? '9999-12-31';
    // Mock entries are unlinked (central-only), so a project perspective reads none of them.
    const items = entries.filter((e) => perspective !== 'project' && e.local_date >= from && e.local_date <= to)
      .map((e) => ({ ...e, project_id: linkages.get(e.id)?.project_ref ?? null, project_code: null, state: e.approval,
        linkage: linkages.get(e.id) ?? NO_LINKAGE }));
    return HttpResponse.json({ perspective, project_id: projectId, from, to,
      totals: { entries: items.length, open: items.filter((e) => e.open).length, pending: items.filter((e) => e.approval === 'pending').length,
        approved: items.filter((e) => e.approval === 'approved').length, rejected: items.filter((e) => e.approval === 'rejected').length,
        on_site: items.filter((e) => e.in_on_site).length, people: new Set(items.map((e) => e.user_id)).size, linked: items.filter((e) => e.linkage.project_ref).length },
      items, timesheets: { totals: { weeks: 0, submitted: 0, approved: 0, returned: 0, linked: 0 }, items: [] } });
  }),
  http.post(`${B}/admin/attendance/linkage`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { kind: string; id: string; project_id?: string | null; plan_item_id?: string | null;
      pmo_request_ref?: string | null; responsible_id?: string | null; due_date?: string | null };
    const parts = [b.project_id, b.plan_item_id, b.pmo_request_ref, b.responsible_id, b.due_date];
    if (parts.some((x) => x) && parts.some((x) => !x)) return problem(422, 'validation_failed', 'PMO linkage is all-or-none.');
    const linkage: AttendancePmoLinkage = { project_ref: b.project_id ?? null, plan_item_ref: b.plan_item_id ?? null,
      pmo_request_ref: b.pmo_request_ref ?? null, responsible_ref: b.responsible_id ?? null, due_date: b.due_date ?? null };
    if (b.kind === 'attendance') linkages.set(b.id, linkage);
    return HttpResponse.json({ kind: b.kind, id: b.id, linkage });
  }),
  http.get(`${B}/admin/attendance/holidays`, ({ request }) => {
    const g = guard(); if (g) return g;
    const year = Number(new URL(request.url).searchParams.get('year'));
    return HttpResponse.json({ year, items: [{ date: `${year}-12-24`, name: 'Independence Day', name_ar: 'عيد الاستقلال', kind: 'national', tentative: false }] });
  }),
  http.get(`${B}/admin/attendance/exceptions`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const from = u.searchParams.get('from') ?? '', to = u.searchParams.get('to') ?? '';
    const items = entries.filter((e) => e.local_date >= from && e.local_date <= to).map((e) => ({ ...e, reasons: [...(e.approval === 'pending' ? ['pending_decision'] : []), ...(!e.in_on_site ? ['out_of_range'] : [])] })).filter((e) => e.reasons.length > 0);
    return HttpResponse.json({ from, to, items });
  }),
  http.get(`${B}/admin/attendance/payroll`, ({ request }) => { const g = guard(); if (g) return g; return HttpResponse.json({ month: new URL(request.url).searchParams.get('month'), rows: [] }); }),
  http.get(`${B}/admin/attendance/payroll.csv`, () => { const g = guard(); if (g) return g; return new HttpResponse('\uFEFFuser_id\r\n', { headers: { 'Content-Type': 'text/csv' } }); }),
  http.get(`${B}/admin/attendance/approvals`, ({ request }) => {
    const g = guard(); if (g) return g;
    const status = new URL(request.url).searchParams.get('status') ?? 'pending';
    const pend = entries.filter((e) => e.approval === 'pending');
    const items = (status === 'pending' ? pend : entries.filter((e) => e.approval === 'approved' || e.approval === 'rejected')).map((e) => ({ ...e, age_hours: e.approval === 'pending' ? 1 : null, overdue: false, decided_by_name: e.approval === 'pending' ? null : 'Mock admin', decided_at: null, decision_note: null }));
    return HttpResponse.json({ status, sla_hours: cfg.approval_sla_hours, pending: pend.length, overdue: 0, items });
  }),
  http.post(`${B}/admin/attendance/entries/decide-many`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { ids: string[]; approve: boolean };
    const hit = b.ids.map((id) => entries.find((x) => x.id === id));
    if (hit.some((e) => !e)) return problem(404, 'not_found', 'The entry does not exist.');
    if (hit.some((e) => e!.approval !== 'pending')) return problem(412, 'precondition_failed', 'This entry is not waiting for a decision.');
    hit.forEach((e) => { e!.approval = b.approve ? 'approved' : 'rejected'; });
    return HttpResponse.json({ decided: hit.length, items: hit });
  }),
  http.post(`${B}/admin/attendance/entries/:id/decide`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { approve: boolean };
    const e = entries.find((x) => x.id === params.id);
    if (!e) return problem(404, 'not_found', 'The entry does not exist.');
    if (e.approval !== 'pending') return problem(412, 'precondition_failed', 'This entry is not waiting for a decision.');
    e.approval = b.approve ? 'approved' : 'rejected';
    return HttpResponse.json(e);
  }),
  http.post(`${B}/admin/attendance/entries/:id/adjust`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const e = entries.find((x) => x.id === params.id);
    if (!e) return problem(404, 'not_found', 'The entry does not exist.');
    const b = (await request.json()) as { in_at?: string; out_at?: string };
    if (!e.out_at) return problem(412, 'precondition_failed', 'The person is still clocked in. Adjust after the clock-out.');
    if (b.in_at) e.in_at = b.in_at;
    if (b.out_at) e.out_at = b.out_at;
    e.adjusted = true;
    return HttpResponse.json(e);
  }),
  http.get(`${B}/me/attendance/field-options`, ({ request }) => {
    const g = guard(); if (g) return g;
    const site = new URL(request.url).searchParams.get('site_id') ?? MOCK_ATT_SITE.site_id;
    return HttpResponse.json({ enabled: false, site_id: site,
      field_link: { enabled: false, require_task: true, require_site: true, require_ptw: true, require_ehs_photo: true,
        require_contractor_team: true, require_team_count: true, require_ptw_valid_on_punch_date: true, require_team_active: true,
        max_team_count: 100, link_window_days: 7, offline_enabled: true, notify_on_link: false, notify_out_of_range: true,
        auto_flag_out_of_range: true, distance_report_enabled: true, ai_draft_enabled: false },
      tasks: [], permits_to_work: [], contractor_teams: [] });
  }),
  http.post(`${B}/me/attendance/clock-in-field`, () => problem(403, 'action_forbidden', 'Attendance field linking is switched off.')),
  http.post(`${B}/me/attendance/entries/:id/field-link`, () => problem(403, 'action_forbidden', 'Attendance field linking is switched off.')),
  http.get(`${B}/admin/attendance/field-link/config`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ version: cfg.version, field_link: { enabled: false, require_task: true, require_site: true, require_ptw: true,
      require_ehs_photo: true, require_contractor_team: true, require_team_count: true, require_ptw_valid_on_punch_date: true,
      require_team_active: true, max_team_count: 100, link_window_days: 7, offline_enabled: true, notify_on_link: false,
      notify_out_of_range: true, auto_flag_out_of_range: true, distance_report_enabled: true, ai_draft_enabled: false } },
      { headers: { ETag: `"${cfg.version}"` } });
  }),
  http.put(`${B}/admin/attendance/field-link/config`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    const field_link = { ...b }; delete field_link.reason;
    return HttpResponse.json({ version: cfg.version + 1, field_link }, { headers: { ETag: `"${cfg.version + 1}"` } });
  }),
  http.get(`${B}/admin/attendance/distance-report`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const zero = { punches: 0, linked: 0, unlinked: 0, on_site: 0, out_of_range: 0, avg_distance_m: null, max_distance_m: null,
      avg_out_distance_m: null, team_people: 0, ehs_photos: 0, permits_to_work: 0, contractor_teams: 0, tasks: 0 };
    return HttpResponse.json({ from: u.searchParams.get('from'), to: u.searchParams.get('to'), totals: zero,
      by_site: [], by_day: [], by_task: [], by_ptw: [], by_team: [], rows: [] });
  }),
  http.get(`${B}/admin/attendance/distance-report.csv`, () => new HttpResponse('\uFEFFentry_id\r\n', { headers: { 'Content-Type': 'text/csv' } })),
  http.get(`${B}/admin/attendance/field-dashboard`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ date: new Date().toISOString().slice(0, 10), enabled: false, punches: 0, linked: 0, open: 0,
      out_of_range: 0, avg_distance_m: null, team_people: 0, ehs_photos: 0, permits_to_work: 0, contractor_teams: 0, tasks: 0 });
  }),
  http.post(`${B}/admin/attendance/field-ask-draft`, () => problem(403, 'action_forbidden', 'The attendance Ask draft is switched off.')),
];
