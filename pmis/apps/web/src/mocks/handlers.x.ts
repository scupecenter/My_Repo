// MSW handlers of the phase 4b features X1 to X7 (contract 0.4.10 and 0.7.1): inbox, follow, register comments with mentions, time in state, workload,
// blocked-by and weekly status updates. They behave like the real API where it matters to the screens: the inbox hides what the caller cannot read,
// a mention reaches only people who can read the item (anyone else is dropped silently), only a lead writes a status update, and only the author edits it.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { Comment, Notification, StatusUpdate, UserRef } from '@/api/types';
import { tripoliToday } from '@/lib/today';
import { weekStartOf } from '@/lib/x';
import { ballFor, capacityPlan, db, save, STAFF, toDetail, viewer, type MockTask } from './db';
import { find, guard, page, problem } from './handlers';
import { threadFields } from './commentThreads';
import { assignedJson, assignmentOf } from './assignedComments';
import { staffRef, uid } from './ids';
import { SITE_COUNT, siteIdOf, siteIndex, siteMeta, siteTasks } from './sites';

const B = API_BASE;
const me = (): UserRef => { const v = viewer()!; return { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id ?? undefined }; };
/** A lead in the mock: the System Admin account and the Team Lead account (they hold the reassign right). */
const isLead = () => ['pm', 'reviewer'].includes(viewer()?.key ?? '');
const invalid = (path: string, code = 'invalid') => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code, message: code }] });

// ---- PMO-04 (0.15.9669): allocation mock state. Weekly capacity is 40 hours per person; hours spread evenly over the weeks of the span.
type PmoProposal = { site_id: string; person_id?: string | null; person_name?: string | null; skill_code: string; mode: 'hours' | 'percentages'; hours?: number | null; pct?: number | null; start_date: string; end_date: string; note?: string | null };
type PmoAllocRow = { id: string; site_id: string; site_code: string; region_id: number; person_id: string | null; person_name: string | null; skill_code: string; skill_name: string; mode: 'hours' | 'percentages'; hours: number | null; pct: number | null; start_date: string; end_date: string; status: 'requested' | 'committed' | 'released' | 'cancelled'; note: string | null; decision_reason: string | null; version: number; requested_by_id: string; requested_by_name: string; decided_by_name: string | null; decided_at: string | null; created_at: string; updated_at: string; expired: boolean };
const PMO_WEEK_CAP = 40;
const pmoMonday = (d: string) => { const dt = new Date(`${d}T00:00:00Z`); dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); return dt.toISOString().slice(0, 10); };
const pmoWeeks = (a: string, b: string) => { const out: string[] = []; const d = new Date(`${pmoMonday(a)}T00:00:00Z`); const end = new Date(`${pmoMonday(b)}T00:00:00Z`); while (d <= end) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 7); } return out; };
const pmoWeekly = (x: { mode: string; hours?: number | null; pct?: number | null; start_date: string; end_date: string }) => x.mode === 'percentages' ? Math.round(((x.pct ?? 0) * PMO_WEEK_CAP) / 100 * 100) / 100 : Math.round(((x.hours ?? 0) / Math.max(1, pmoWeeks(x.start_date, x.end_date).length)) * 100) / 100;
const pmoAllocSettingsView = () => ({ pmo_type: null, default_mode: 'hours', default_weekly_hours: 40, over_allocation_pct: 100, request_ttl_days: 7, simulation_weeks: 8, notify_decisions: false, reallocation_enabled: false, reallocation_go_live_weight: 60, reallocation_capacity_weight: 40, reallocation_min_score: 50, reallocation_horizon_weeks: 8, qualification_guard_enabled: true, qualification_warn_only: true, qualification_mode: 'warn', qualification_min_levels: { civil: 'Advanced' }, qualification_proof_required_skills: ['civil'], qualification_certificate_codes: { civil: 'civil_cert' }, critical_skill_codes: ['civil'], critical_skill_requirements: [{ skill_code: 'civil', min_level: 'Advanced', mandatory_certificate: true, certificate_code: 'civil_cert', require_evidence: true, require_expiry: true }], qualification_warn_days: 30, qualification_waiver_enabled: true, qualification_waiver_max_days: 366, qualification_notify_enabled: false, updated_at: null, updated_by: null, version: 1, can_edit: isLead() });
const pmoWorkforce = { enabled: false, horizon_periods: 6, target_utilisation_pct: 85, overload_pct: 100, contractor_share_cap_pct: 40, version: 1, updated_at: null as string | null, updated_by: null };
const pmoWorkforceRows: { id: string; skill: string; period: string; scenario: string; demand_fte: number; supply_fte: number; contractor_fte: number; succession_ready_fte: number; updated_at: string; updated_by: null }[] = [];
const pmoWorkforceView = () => {
  const rows = pmoWorkforceRows.map((r) => {
    const total = r.supply_fte + r.contractor_fte;
    const gap = Math.round((r.demand_fte - total) * 100) / 100;
    const utilisation = total > 0 ? Math.round((100 * r.demand_fte / total) * 100) / 100 : null;
    return { ...r, total_supply_fte: total, gap_fte: gap, utilisation_pct: utilisation,
      contractor_share_pct: total > 0 ? Math.round((100 * r.contractor_fte / total) * 100) / 100 : null,
      succession_coverage_pct: r.supply_fte > 0 ? Math.round((100 * r.succession_ready_fte / r.supply_fte) * 100) / 100 : null,
      hiring_need_fte: Math.round(Math.max(0, r.demand_fte / (pmoWorkforce.target_utilisation_pct / 100) - total) * 100) / 100,
      status: utilisation !== null && utilisation > pmoWorkforce.overload_pct ? 'overloaded' : gap > 0 ? 'short' : gap < 0 ? 'surplus' : 'balanced' };
  });
  const names = [...new Set(rows.map((r) => r.scenario))];
  return { ...pmoWorkforce, can_edit: isLead(), rows,
    contractor_cap_breaches: rows.filter((r) => r.contractor_share_pct !== null && r.contractor_share_pct > pmoWorkforce.contractor_share_cap_pct).map((r) => `${r.skill}:${r.period}`),
    succession_thin_spots: rows.filter((r) => r.supply_fte > 0 && (r.succession_coverage_pct ?? 0) < 25).map((r) => `${r.skill}:${r.period}`),
    scenarios: names.map((name) => { const rs = rows.filter((r) => r.scenario === name); const total = rs.reduce((a, r) => a + r.total_supply_fte, 0);
      return { name, shortfall_fte: Math.round(rs.reduce((a, r) => a + Math.max(0, r.gap_fte), 0) * 100) / 100,
        overloaded_periods: rs.filter((r) => r.status === 'overloaded').length,
        contractor_share_pct: total > 0 ? Math.round((100 * rs.reduce((a, r) => a + r.contractor_fte, 0) / total) * 100) / 100 : null }; }) };
};
const pmoReprioritization = { enabled: false, funding_weight: 40, risk_weight: 35, strategy_weight: 25, min_change_score: 5, max_rank_move: 3, version: 1, updated_at: null as string | null, updated_by: null };
type PmoRpDecision = { id: string; proposer_id: string; approver: { id: string; display_name: string; employee_id: string | null } | null; status: string; approved_ids: string[]; rejected_ids: string[]; proposals: unknown[]; reason: string; created_at: string };
const pmoRpDecisions: PmoRpDecision[] = [];
const pmoRpView = () => ({ ...pmoReprioritization, can_edit: isLead(), decisions: pmoRpDecisions });
const pmoRpPropose = (items: { id: string; current_rank: number; current_score: number; funding_delta_pct: number; risk_delta: number; strategy_delta: number }[]) => {
  if (!pmoReprioritization.enabled) return [];
  const cfg = pmoReprioritization; const total = cfg.funding_weight + cfg.risk_weight + cfg.strategy_weight;
  if (total <= 0) return [];
  const clamp = (v: number) => Math.max(-100, Math.min(100, v));
  const scored = items.map((item) => {
    const parts = [
      { driver: 'funding', value: (clamp(item.funding_delta_pct) * cfg.funding_weight) / total },
      { driver: 'risk', value: (-clamp(item.risk_delta) * cfg.risk_weight) / total },
      { driver: 'strategy', value: (clamp(item.strategy_delta) * cfg.strategy_weight) / total },
    ];
    const delta = Math.round(parts.reduce((a, p) => a + p.value, 0) * 100) / 100;
    return { item, delta, drivers: parts.filter((p) => Math.abs(p.value) >= 1).sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).map((p) => p.driver), proposed: Math.round((item.current_score + delta) * 100) / 100 };
  });
  const ordered = [...scored].sort((a, b) => b.proposed - a.proposed || a.item.current_rank - b.item.current_rank || a.item.id.localeCompare(b.item.id));
  const out: { id: string; from_rank: number; to_rank: number; current_score: number; proposed_score: number; score_delta: number; drivers: string[]; requires_approval: true; applied: false }[] = [];
  ordered.forEach((entry, index) => {
    const capped = Math.max(entry.item.current_rank - cfg.max_rank_move, Math.min(entry.item.current_rank + cfg.max_rank_move, index + 1));
    if (Math.abs(entry.delta) < cfg.min_change_score || capped === entry.item.current_rank) return;
    out.push({ id: entry.item.id, from_rank: entry.item.current_rank, to_rank: capped, current_score: entry.item.current_score, proposed_score: entry.proposed, score_delta: entry.delta, drivers: entry.drivers, requires_approval: true, applied: false });
  });
  return out.sort((a, b) => a.to_rank - b.to_rank || a.id.localeCompare(b.id));
};
const pmoAllocations: PmoAllocRow[] = [
  { id: 'a0000000-0000-4000-8000-000000000001', site_id: siteIdOf(0), site_code: 'TR101', region_id: 1, person_id: uid('1003'), person_name: 'Omar Khalid', skill_code: 'civil', skill_name: 'Civil', mode: 'hours', hours: 40, pct: null, start_date: '2026-12-14', end_date: '2026-12-18', status: 'requested', note: null, decision_reason: null, version: 1, requested_by_id: uid('1002'), requested_by_name: 'Sara Ahmed', decided_by_name: null, decided_at: null, created_at: '2026-12-10T10:00:00.000Z', updated_at: '2026-12-10T10:00:00.000Z', expired: false },
  { id: 'a0000000-0000-4000-8000-000000000002', site_id: siteIdOf(0), site_code: 'TR101', region_id: 1, person_id: uid('1004'), person_name: 'Layla Mansour', skill_code: 'civil', skill_name: 'Civil', mode: 'hours', hours: 100, pct: null, start_date: '2026-12-14', end_date: '2026-12-18', status: 'committed', note: null, decision_reason: 'December cover', version: 2, requested_by_id: uid('1002'), requested_by_name: 'Sara Ahmed', decided_by_name: 'Admin', decided_at: '2026-12-10T11:00:00.000Z', created_at: '2026-12-10T10:00:00.000Z', updated_at: '2026-12-10T11:00:00.000Z', expired: false },
];
const pmoSimulations: { id: string; name: string; note: string | null; region_id: number | null; version: number; summary: { as_of: string; proposals: number; people: number; over: number; tight: number; ok: number }; created_at: string; updated_at: string; proposal_list: PmoProposal[] }[] = [];
type PmoWaiverRow = { id: string; person_id: string; person_name: string | null; skill_code: string; authority?: string; valid_from: string; valid_until: string; reason: string; status: 'active' | 'revoked'; approved_by: string; approved_by_name: string; version: number; created_at: string; updated_at: string };
const pmoWaivers: PmoWaiverRow[] = [];
const pmoQualification = (personId: string, skill: string) => {
  const waiver = pmoWaivers.find((w) => w.person_id === personId && w.skill_code === skill && w.status === 'active') ?? null;
  if (waiver) return { skill_code: skill, critical: true, mode: 'warn', eligible: true, blocked: false, warning: true, status: 'exempt', valid_until: '2026-12-31', level: 'Practitioner', min_level: 'Advanced', certificate_code: 'civil_cert', evidence_ref: null, waiver, exemption: waiver, errors: [], warnings: [`qualification_expired:${skill}`, `qualification_exempt:${skill}:${waiver.valid_until}`] };
  if (personId === uid('1004')) return { skill_code: skill, critical: true, mode: 'warn', eligible: true, blocked: false, warning: true, status: 'expiring_soon', valid_until: '2027-01-15', level: 'Advanced', min_level: 'Advanced', certificate_code: 'civil_cert', evidence_ref: 'doc:layla', waiver: null, errors: [], warnings: [`qualification_expiring_soon:${skill}:2027-01-15`] };
  return { skill_code: skill, critical: true, mode: 'warn', eligible: true, blocked: false, warning: true, status: 'expired', valid_until: '2026-12-31', level: 'Practitioner', min_level: 'Advanced', certificate_code: 'civil_cert', evidence_ref: null, waiver: null, errors: [], warnings: [`qualification_expired:${skill}`] };
};
const pmoProposalErrors = (list: PmoProposal[]) => {
  const errs: { path: string; code: string }[] = [];
  if (list.length > 20) errs.push({ path: '/proposals', code: 'too_many' });
  list.forEach((a, i) => {
    if (!a.site_id) errs.push({ path: `/proposals/${i}/site_id`, code: 'required' });
    if (!a.person_id && !a.person_name) errs.push({ path: `/proposals/${i}/person_id`, code: 'required' });
    if (!/^[a-z0-9_]{2,30}$/.test(a.skill_code ?? '')) errs.push({ path: `/proposals/${i}/skill_code`, code: 'invalid' });
    if (a.mode !== 'hours' && a.mode !== 'percentages') errs.push({ path: `/proposals/${i}/mode`, code: 'invalid' });
    if (a.mode === 'hours' && !(a.hours && a.hours > 0)) errs.push({ path: `/proposals/${i}/hours`, code: 'out_of_range' });
    if (a.mode === 'percentages' && !(a.pct && a.pct >= 1 && a.pct <= 100)) errs.push({ path: `/proposals/${i}/pct`, code: 'out_of_range' });
    if (!a.start_date || !a.end_date || a.end_date < a.start_date) errs.push({ path: `/proposals/${i}/end_date`, code: 'invalid' });
  });
  return errs;
};
const pmoLoadRows = (region: number | null, extra?: Omit<PmoProposal, 'site_id' | 'skill_code'> | null, excludeId?: string) => {
  const key = (person_id: string | null, person_name: string | null) => `${person_id ?? ''}|${person_name ?? ''}`;
  const rows = new Map<string, { person_id: string | null; person_name: string | null; week: string; allocated: number; ids: string[] }>();
  const add = (person_id: string | null, person_name: string | null, week: string, hours: number, id?: string) => {
    const k = `${key(person_id, person_name)}|${week}`;
    const r = rows.get(k) ?? { person_id, person_name, week, allocated: 0, ids: [] };
    r.allocated = Math.round((r.allocated + hours) * 100) / 100;
    if (id) r.ids.push(id);
    rows.set(k, r);
  };
  for (const a of pmoAllocations) {
    if (a.status !== 'committed' || (region !== null && a.region_id !== region) || a.id === excludeId) continue;
    for (const w of pmoWeeks(a.start_date, a.end_date)) add(a.person_id, a.person_name, w, pmoWeekly(a), a.id);
  }
  if (extra) for (const w of pmoWeeks(extra.start_date, extra.end_date)) add(extra.person_id ?? null, extra.person_name ?? null, w, pmoWeekly(extra));
  return [...rows.values()].map((r) => ({ person_id: r.person_id, person_name: r.person_name ?? r.person_id, week: r.week, capacity_hours: PMO_WEEK_CAP, allocated_hours: r.allocated, load_pct: Math.round((r.allocated / PMO_WEEK_CAP) * 100), status: r.allocated / PMO_WEEK_CAP > 1 ? 'over' as const : r.allocated / PMO_WEEK_CAP > 0.85 ? 'tight' as const : 'ok' as const, allocation_ids: r.ids }));
};
const pmoConflicts = (region: number | null, extra?: Omit<PmoProposal, 'site_id' | 'skill_code'> | null, excludeId?: string) => pmoLoadRows(region, extra, excludeId).filter((r) => r.status === 'over');
const pmoSimulate = (proposals: PmoProposal[], region: number | null) => {
  const rows = pmoLoadRows(region);
  const byKey = new Map(rows.map((r) => [`${r.person_id ?? ''}|${r.person_name ?? ''}|${r.week}`, r]));
  for (const p of proposals) {
    for (const w of pmoWeeks(p.start_date, p.end_date)) {
      const k = `${p.person_id ?? ''}|${p.person_name ?? ''}|${w}`;
      const cur = byKey.get(k);
      const add = pmoWeekly(p);
      if (cur) { cur.allocated_hours = Math.round((cur.allocated_hours + add) * 100) / 100; cur.load_pct = Math.round((cur.allocated_hours / PMO_WEEK_CAP) * 100); cur.status = cur.load_pct > 100 ? 'over' : cur.load_pct > 85 ? 'tight' : 'ok'; }
      else byKey.set(k, { person_id: p.person_id ?? null, person_name: p.person_name ?? p.person_id ?? null, week: w, capacity_hours: PMO_WEEK_CAP, allocated_hours: add, load_pct: Math.round((add / PMO_WEEK_CAP) * 100), status: add / PMO_WEEK_CAP > 1 ? 'over' : add / PMO_WEEK_CAP > 0.85 ? 'tight' : 'ok', allocation_ids: [] });
    }
  }
  const all = [...byKey.values()].sort((a, b) => b.load_pct - a.load_pct || a.week.localeCompare(b.week));
  const people = new Set(all.map((r) => `${r.person_id ?? ''}|${r.person_name ?? ''}`)).size;
  return { as_of: tripoliToday(), region_id: region, weeks: 8, proposals: proposals.length, totals: { people, over: all.filter((r) => r.status === 'over').length, tight: all.filter((r) => r.status === 'tight').length, ok: all.filter((r) => r.status === 'ok').length }, rows: all };
};

// ---------------------------------------------------------------------------------------------------------------- mentions
/**
 * The people a comment names (ids and `@1234` tokens). In the mock a person can read the item when the registry has them as active and their account is not the
 * pending one; the rest is dropped silently, so the answer never says whether someone exists.
 */
export function resolveMentions(text: string, ids: string[] | undefined): UserRef[] {
  const wanted = new Set<string>();
  for (const m of text.matchAll(/(?:^|[\s(])@(\d{4})\b/g)) wanted.add(m[1] as string);
  for (const id of ids ?? []) { const s = STAFF.find((x) => uid(x.employee_id) === id); if (s) wanted.add(s.employee_id); }
  const v = viewer();
  return STAFF.filter((s) => wanted.has(s.employee_id) && s.status === 'active' && s.employee_id !== v?.employee_id && !['1211'].includes(s.employee_id)).slice(0, 20).map(staffRef);
}

// ---------------------------------------------------------------------------------------------------------------- X1 inbox
const KINDS = new Set(['task_assigned', 'task_returned', 'task_approved', 'approval_due', 'reassigned', 'absence_alert', 'idle_task_alert', 'no_holder', 'holiday_tentative', 'delegation', 'mfa_exemption', 'template_updated', 'import_batch', 'system', 'mention', 'task_rejected', 'no_eligible_holder', 'register_assigned', 'register_rejected', 'gate_closed_again', 'sla_negative_duration', 'followed_change']);
const asleep = (n: Notification) => !!n.snoozed_until && Date.parse(n.snoozed_until) > Date.now();
const newest = (a: Notification, b: Notification) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? 1 : -1);

function inboxPage(q: URLSearchParams) {
  const kind = q.get('kind'), snoozed = q.get('snoozed') ?? 'hide', limit = Number(q.get('limit') ?? 50);
  if (kind && !KINDS.has(kind)) return invalid('/kind');
  if (!['hide', 'only', 'include'].includes(snoozed)) return invalid('/snoozed');
  const all = [...db().notifications].sort(newest);
  let rows = all.filter((n) => (!kind || n.kind === kind) && (q.get('unread_only') !== 'true' || !n.read_at));
  rows = rows.filter((n) => (snoozed === 'include' ? true : snoozed === 'only' ? asleep(n) : !asleep(n)));
  const from = Number(q.get('cursor') ? atob(q.get('cursor') as string) : 0) || 0;
  const items = rows.slice(from, from + limit);
  return HttpResponse.json({
    items, page: { limit, next_cursor: from + limit < rows.length ? btoa(String(from + limit)) : null },
    unread_count: all.filter((n) => !n.read_at && !asleep(n)).length,
  });
}

const note = (id: string) => db().notifications.find((n) => n.id === id);

// ---------------------------------------------------------------------------------------------------------------- X4 to X6
const DAY = 86_400_000;
const STATE_LEVEL: Record<string, 'entry' | 'review' | 'approve' | null> = { open: 'entry', entry: 'entry', rejected: 'entry', in_review: 'review', in_approval: 'approve', locked: null, approved: null };

/** A history the screen can show: L1 for three days, then the current level (still open), or both closed for an approved task. */
function visitsOf(t: MockTask) {
  const now = Date.parse(`${tripoliToday()}T08:00:00Z`);
  const lvl = STATE_LEVEL[t.state] ?? null;
  const holder = (emp: string) => staffRef(STAFF.find((s) => s.employee_id === emp) ?? STAFF[0]!);
  const seg = (state: 'entry' | 'review' | 'approve', from: number, to: number | null, by?: string) => {
    const end = to ?? now;
    return { state, started_at: new Date(from).toISOString(), ended_at: to === null ? null : new Date(to).toISOString(), seconds: Math.round((end - from) / 1000), working_days: Math.max(0, Math.round((end - from) / DAY * 5 / 7)), ...(by ? { handled_by: holder(by) } : {}) };
  };
  if (t.state === 'locked') return [];
  if (t.state === 'approved') return [seg('entry', now - 7 * DAY, now - 4 * DAY, t.entered_by), seg('approve', now - 4 * DAY, now - 3 * DAY, '1001')];
  if (lvl === 'entry') return [seg('entry', now - 2 * DAY, null)];
  return [seg('entry', now - 5 * DAY, now - 2 * DAY, t.entered_by), seg(lvl ?? 'approve', now - 2 * DAY, null)];
}

function timeInState(t: MockTask) {
  const segments = visitsOf(t);
  const items = (['entry', 'review', 'approve'] as const).map((state) => {
    const mine = segments.filter((s) => s.state === state);
    return { state, visits: mine.length, total_seconds: mine.reduce((a, s) => a + s.seconds, 0), longest_seconds: Math.max(0, ...mine.map((s) => s.seconds)), working_days: mine.reduce((a, s) => a + s.working_days, 0) };
  });
  const open = segments.find((s) => s.ended_at === null);
  return { task_id: t.id, current_state: open ? open.state : null, items, segments };
}

const OPEN = new Set(['open', 'entry', 'in_review', 'in_approval']);
function workload(region: number | null) {
  const rows = new Map<string, { holder: UserRef; team: 'cw' | 'te' | 'both' | 'none'; open: number; late: number; by_level: { entry: number; review: number; approve: number } }>();
  const none = { open: 0, late: 0 };
  const tasks = [...db().tasks, ...db().extra, ...Object.values(db().ov)].filter((t) => OPEN.has(t.state) && (region === null || t.region_id === region));
  for (const t of tasks) {
    const b = ballFor(t);
    const late = t.sla?.colour === 'red';
    const users = b.holders.filter((h) => h.employee_id);
    if (!users.length) { none.open += 1; none.late += late ? 1 : 0; continue; }
    for (const h of users) {
      const s = STAFF.find((x) => x.employee_id === h.employee_id);
      const r = rows.get(h.employee_id as string) ?? { holder: staffRef(s ?? STAFF[0]!), team: ((s?.team as 'cw') ?? 'none'), open: 0, late: 0, by_level: { entry: 0, review: 0, approve: 0 } };
      r.open += 1; r.late += late ? 1 : 0; r.by_level[(b.level_kind ?? 'entry') as 'entry'] += 1;
      rows.set(h.employee_id as string, r);
    }
  }
  return { items: [...rows.values()].sort((a, b) => b.late - a.late || b.open - a.open || a.holder.display_name.localeCompare(b.holder.display_name)), no_holder: none };
}

/** Every comment of the mock, task threads and register threads together (PM item 18 actions address a comment by id alone). */
const everyComment = (): Comment[] => [...db().tasks, ...db().extra].flatMap((t) => t.comments ?? []).concat(Object.values(db().x.regComments).flat());

const planFreezes: { id: string; label: string; note: string | null; site_count: number; row_count: number; frozen_at: string; frozen_by_name: string }[] = [];
export const xHandlers = [
  // ---- X1
  http.get(`${B}/notifications`, ({ request }) => { const g = guard(); if (g) return g; return inboxPage(new URL(request.url).searchParams); }),
  http.post(`${B}/notifications/read-all`, () => {
    const g = guard(); if (g) return g;
    db().notifications.forEach((n) => { if (!n.read_at && !asleep(n)) n.read_at = new Date().toISOString(); });
    save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/notifications/:id/read`, ({ params }) => { const g = guard(); if (g) return g; const n = note(params.id as string); if (!n) return problem(404, 'not_found', 'Not found'); n.read_at ??= new Date().toISOString(); save(); return HttpResponse.json(n); }),
  http.post(`${B}/notifications/:id/unread`, ({ params }) => { const g = guard(); if (g) return g; const n = note(params.id as string); if (!n) return problem(404, 'not_found', 'Not found'); n.read_at = null; save(); return HttpResponse.json(n); }),
  http.post(`${B}/notifications/:id/snooze`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const n = note(params.id as string); if (!n) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { until?: unknown };
    if (!('until' in b) || Object.keys(b).length !== 1) return invalid('/until');
    if (b.until === null) n.snoozed_until = null;
    else {
      const t = typeof b.until === 'string' ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(b.until) ? `${b.until}T00:00:00+02:00` : b.until) : Number.NaN;
      if (Number.isNaN(t) || t <= Date.now() || t > Date.now() + 366 * DAY) return invalid('/until');
      n.snoozed_until = new Date(t).toISOString();
    }
    save();
    return HttpResponse.json(n);
  }),

  // ---- X2
  http.get(`${B}/me/follows`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [...db().x.follows].reverse() }); }),
  http.put(`${B}/sites/:id/follow`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = siteIndex(params.id as string);
    if (!Number.isInteger(i) || i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'Not found');
    const m = siteMeta(i);
    let f = db().x.follows.find((x) => x.entity_type === 'site' && x.entity_id === m.id);
    if (!f) { f = { id: crypto.randomUUID(), entity_type: 'site', entity_id: m.id, register_key: null, site_id: m.id, label: `${m.code} ${m.name}`, created_at: new Date().toISOString() }; db().x.follows.push(f); save(); }
    return HttpResponse.json(f);
  }),
  http.delete(`${B}/sites/:id/follow`, ({ params }) => { const g = guard(); if (g) return g; db().x.follows = db().x.follows.filter((x) => !(x.entity_type === 'site' && x.entity_id === params.id)); save(); return new HttpResponse(null, { status: 204 }); }),
  http.put(`${B}/registers/:key/records/:id/follow`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = db().reg.records.find((x) => x.id === params.id && x.register_key === params.key);
    if (!r) return problem(404, 'not_found', 'Not found');
    let f = db().x.follows.find((x) => x.entity_type === 'register_record' && x.entity_id === r.entity_id);
    if (!f) {
      const sid = r.site_index !== null ? siteIdOf(r.site_index) : null;
      f = { id: crypto.randomUUID(), entity_type: 'register_record', entity_id: r.entity_id, register_key: r.register_key, site_id: sid, label: `${r.register_key} v${r.version_no}`, created_at: new Date().toISOString() };
      db().x.follows.push(f); save();
    }
    return HttpResponse.json(f);
  }),
  http.delete(`${B}/registers/:key/records/:id/follow`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = db().reg.records.find((x) => x.id === params.id && x.register_key === params.key);
    if (r) { db().x.follows = db().x.follows.filter((x) => !(x.entity_type === 'register_record' && x.entity_id === r.entity_id)); save(); }
    return new HttpResponse(null, { status: 204 });
  }),

  // ---- X3 (register records; task comments are in handlers.sites.ts and call resolveMentions)
  http.get(`${B}/registers/:key/records/:id/comments`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = db().reg.records.find((x) => x.id === params.id && x.register_key === params.key);
    if (!r) return problem(404, 'not_found', 'Not found');
    return page(db().x.regComments[r.entity_id] ?? []);
  }),
  http.post(`${B}/registers/:key/records/:id/comments`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = db().reg.records.find((x) => x.id === params.id && x.register_key === params.key);
    if (!r) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { body?: string; mention_user_ids?: string[]; parent_id?: string; cell_key?: string; assignee_id?: string; assignment_due_on?: string };
    if (!b.body?.trim() || b.body.length > 4000) return invalid('/body');
    const asg = assignmentOf(b);
    if (asg && 'error' in asg) return problem(422, 'validation_failed', 'The assignment is not accepted.');
    const tf = threadFields(b, db().x.regComments[r.entity_id] ?? []);
    if ('error' in tf) return tf.error === 'missing' ? problem(404, 'not_found', 'Not found') : problem(422, 'validation_failed', 'The reply is not accepted.');
    const c: Comment = { id: crypto.randomUUID(), author: me(), body: b.body.trim(), is_rejection_note: false, assignment: asg, mentions: resolveMentions(b.body, b.mention_user_ids), parent_id: tf.parent_id, cell_key: tf.cell_key, created_at: new Date().toISOString() };
    db().x.regComments[r.entity_id] = [...(db().x.regComments[r.entity_id] ?? []), c];
    save();
    return HttpResponse.json(c, { status: 201 });
  }),

  // ---- 0.15.480: frozen plans (in memory)
  http.get(`${B}/plan-freezes`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [...planFreezes].reverse(), can_freeze: true });
  }),
  http.post(`${B}/plan-freezes`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { label?: string; note?: string | null };
    if (!b.label?.trim() || b.label.length > 120) return invalid('/label');
    const f = { id: crypto.randomUUID(), label: b.label.trim(), note: b.note ?? null, site_count: 3, row_count: 12, frozen_at: new Date().toISOString(), frozen_by_name: 'Admin' };
    planFreezes.push(f);
    return HttpResponse.json({ id: f.id, sites: f.site_count, rows: f.row_count }, { status: 201 });
  }),
  http.delete(`${B}/plan-freezes/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = planFreezes.findIndex((f) => f.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    planFreezes.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/plan-freezes/:id/report`, ({ params }) => {
    const g = guard(); if (g) return g;
    const f = planFreezes.find((x) => x.id === params.id);
    if (!f) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({
      freeze: { id: f.id, label: f.label, note: f.note, frozen_at: f.frozen_at }, as_of: tripoliToday(),
      totals: { rows: 12, done: 8, done_late: 3, open_overdue: 2, avg_days: 4.5 },
      stages: [{ code: 'MS1', name_en: 'Site acquired', name_ar: null, rows: 6, done: 6, done_late: 1, open_overdue: 0, avg_days: 2, worst_days: 9 }, { code: 'MS2', name_en: 'Design approved', name_ar: null, rows: 6, done: 2, done_late: 2, open_overdue: 2, avg_days: 12, worst_days: 20 }],
      regions: [{ region_id: 1, rows: 12, done: 8, done_late: 3, open_overdue: 2, avg_days: 4.5 }],
      contractors: [{ contractor: 'Civil Co', rows: 12, done: 8, done_late: 3, open_overdue: 2, avg_days: 4.5, worst_days: 20 }],
      contractor_source: { field: 'Site Master column AJ (Contractor Name): the party of the first active CW order of the site', source: 'register_records (register_key procurement, latest approved) + external_parties, the 0107/0119 rule of column AJ' },
      worst: [{ site_id: crypto.randomUUID(), site_code: 'TRP-001', region_id: 1, code: 'MS2', base: '2026-10-01', actual: null, days: 20, open: true }],
    });
  }),

  // ---- PM item 18 (0.15.247): a 👍 reaction and a resolved flag on any comment (task or register record)
  http.put(`${B}/comments/:id/reactions`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const c = everyComment().find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    const { emoji } = (await request.json()) as { emoji?: string };
    if (emoji !== '👍') return invalid('/emoji', 'unsupported');
    const rs = c.reactions ?? [];
    const cur = rs.find((r) => r.emoji === emoji);
    if (cur) cur.mine = true;
    else rs.push({ emoji, count: 1, mine: true });
    c.reactions = rs;
    save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete(`${B}/comments/:id/reactions`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const c = everyComment().find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    const { emoji } = (await request.json()) as { emoji?: string };
    const cur = (c.reactions ?? []).find((r) => r.emoji === emoji);
    if (cur?.mine) {
      cur.count -= 1;
      cur.mine = false;
      if (cur.count <= 0) c.reactions = (c.reactions ?? []).filter((r) => r !== cur);
      save();
    }
    return new HttpResponse(null, { status: 204 });
  }),
  // ---- FT-38 (4286): assigned comments
  http.put(`${B}/comments/:id/assignment`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const c = everyComment().find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.x.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { assignee_id?: string | null; due_on?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    if (b.assignee_id === null) { c.assignment = null; save(); return HttpResponse.json(assignedJson(c)); }
    const a = assignmentOf({ assignee_id: b.assignee_id, assignment_due_on: b.due_on });
    if (!a || 'error' in a) return problem(422, 'validation_failed', 'The assignment is not accepted.');
    c.assignment = a;
    save();
    return HttpResponse.json(assignedJson(c));
  }),
  http.post(`${B}/comments/:id/assignment/done`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const c = everyComment().find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    if (!c.assignment) return problem(409, 'invalid_transition', 'The comment is not assigned.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.x.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { done?: boolean; reason?: string };
    if ((b.reason ?? '').trim().length < 3 || typeof b.done !== 'boolean') return invalid('/reason');
    c.assignment = { ...c.assignment, done_at: b.done ? new Date().toISOString() : null };
    save();
    return HttpResponse.json(assignedJson(c));
  }),
  http.get(`${B}/assigned-comments`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams;
    const scope = u.get('scope') ?? 'mine', status = u.get('status') ?? 'open';
    if (!['mine', 'by_me'].includes(scope) || !['open', 'done', 'all'].includes(status)) return problem(422, 'validation_failed', 'Unknown scope or status.');
    const me = uid(viewer()?.employee_id ?? '9999');
    const items = everyComment().filter((c) => c.assignment && (scope === 'mine' ? c.assignment.assignee.id === me : c.assignment.assigned_by?.id === me)
      && (status === 'all' || (status === 'open' ? !c.assignment.done_at : !!c.assignment.done_at)))
      .sort((a, b) => (a.assignment?.due_on ?? '9999').localeCompare(b.assignment?.due_on ?? '9999')).map(assignedJson);
    return HttpResponse.json({ items });
  }),
  http.put(`${B}/comments/:id/resolved`, ({ params }) => {
    const g = guard(); if (g) return g;
    const c = everyComment().find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    c.resolved = { at: new Date().toISOString(), by: me() };
    save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete(`${B}/comments/:id/resolved`, ({ params }) => {
    const g = guard(); if (g) return g;
    const c = everyComment().find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    delete c.resolved;
    save();
    return new HttpResponse(null, { status: 204 });
  }),

  // ---- X4 to X6
  http.get(`${B}/tasks/:id/time-in-state`, ({ params }) => { const g = guard(); if (g) return g; const t = find(params.id as string); return t ? HttpResponse.json(timeInState(t)) : problem(404, 'not_found', 'Task not found'); }),
  http.get(`${B}/tasks/:id/blocked-by`, ({ params }) => {
    const g = guard(); if (g) return g;
    const t = find(params.id as string);
    if (!t) return problem(404, 'not_found', 'Task not found');
    const reasons = toDetail(t).lock_reasons ?? [];
    const sibs = t.site_id.startsWith('50000000') ? siteTasks(siteIndex(t.site_id)) : [];
    const items = reasons.map((r) => {
      const p = r.kind === 'predecessor_not_approved' ? sibs.find((x) => x.task_code === r.ref_code) : undefined;
      return { kind: r.kind, ref_code: r.ref_code ?? null, message: r.message, ...(p ? { task: { id: p.id, task_code: p.task_code, name_en: p.name_en, state: p.state } } : {}) };
    });
    return HttpResponse.json({ task_id: t.id, state: t.state, blocked: items.length > 0, items });
  }),
  http.get(`${B}/reports/team-calendar`, () => {
    const g = guard(); if (g) return g;
    if (!['pm', 'reviewer'].includes(viewer()?.key ?? '')) return problem(403, 'module_forbidden', 'You cannot use reports');
    return HttpResponse.json({ items: [
      { task_id: uid('9001'), site_id: uid('9101'), site_code: 'TR101', name_en: 'Survey', date: '2026-03-10', late: false, holder: { id: uid('9201'), display_name: 'Sara', employee_id: null } },
      { task_id: uid('9002'), site_id: uid('9102'), site_code: 'TR102', name_en: 'Install', date: '2026-03-10', late: false, holder: null },
    ] });
  }),
  http.get(`${B}/reports/workload`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!['pm', 'reviewer'].includes(viewer()?.key ?? '')) return problem(403, 'module_forbidden', 'You cannot use reports');
    const r = new URL(request.url).searchParams.get('region_id');
    if (r && !/^[1-7]$/.test(r)) return invalid('/region_id');
    return HttpResponse.json(workload(r ? Number(r) : null));
  }),
  http.get(`${B}/reports/state-durations`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!['pm', 'reviewer'].includes(viewer()?.key ?? '')) return problem(403, 'module_forbidden', 'You cannot use reports');
    const q = new URL(request.url).searchParams;
    const entity = q.get('entity_type');
    if (entity !== 'task' && entity !== 'register_record') return invalid('/entity_type');
    const region = q.get('region_id');
    const rows = entity === 'task'
      ? [{ region_id: 1, group_key: 'execution', state: 'entry', count: 12, median_working_days: 2, p85_working_days: 5 }, { region_id: 2, group_key: 'execution', state: 'approve', count: 7, median_working_days: 1, p85_working_days: 3 }]
      : [{ region_id: 1, group_key: 'procurement', state: 'review', count: 9, median_working_days: 3, p85_working_days: 8 }];
    return HttpResponse.json({ entity_type: entity, items: rows.filter((r) => !region || String(r.region_id) === region) });
  }),
  http.get(`${B}/sites/:siteId/stage-times`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!/^[0-9a-f-]{36}$/i.test(String(params.siteId))) return problem(404, 'not_found', 'Site not found');
    return HttpResponse.json({ site_id: params.siteId, site_code: 'TRP-0001', as_of: '2026-11-28', stages: [
      { code: 'MS1', seq: 1, name_en: 'Acquisition', name_ar: 'الاستحواذ', state: 'done', started: '2026-08-01', finished: '2026-09-10', days: 40, planned_days: 30, over_plan_days: 10, tasks: 4, done: 4, rank: 1 },
      { code: 'MS2', seq: 2, name_en: 'Design', name_ar: 'التصميم', state: 'done', started: '2026-09-11', finished: '2026-09-25', days: 14, planned_days: 14, over_plan_days: 0, tasks: 3, done: 3, rank: 3 },
      { code: 'MS3', seq: 3, name_en: 'Civil works', name_ar: 'الأعمال المدنية', state: 'open', started: '2026-09-26', finished: null, days: 63, planned_days: 45, over_plan_days: 18, tasks: 6, done: 2, rank: 2 },
      { code: 'MS4', seq: 4, name_en: 'Installation', name_ar: 'التركيب', state: 'not_started', started: null, finished: null, days: null, planned_days: null, over_plan_days: null, tasks: 5, done: 0, rank: null },
    ] });
  }),
  http.get(`${B}/knowledge/lessons`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const q = (u.searchParams.get('q') ?? '').toLowerCase();
    const cat = u.searchParams.get('category');
    const site = u.searchParams.get('site_id');
    const offset = Number(u.searchParams.get('offset') ?? '0');
    const SITE = { id: '00000000-0000-4000-8000-000000000001', site_code: 'TRP-0001', name: 'Test site' };
    const all = [
      { id: '00000000-0000-4000-8000-0000000000b1', entity_id: '00000000-0000-4000-8000-0000000000c1', state: 'approved', title: 'Mast base cast before the permit', category: 'Safety', lesson_date: '2026-11-20', lesson: 'Check the permit before the pour.', what_happened: 'The pour started without the signed permit.', recommendation: 'Add the permit to the pre-pour list.', applied_to: 'All civil teams', source: 'Site visit', closed_date: null, site: SITE, region_id: 1 },
      { id: '00000000-0000-4000-8000-0000000000b2', entity_id: '00000000-0000-4000-8000-0000000000c2', state: 'approved', title: 'Cable delivered to the wrong yard', category: 'Procurement', lesson_date: '2026-11-02', lesson: 'Confirm the delivery yard in the order.', what_happened: null, recommendation: null, applied_to: null, source: null, closed_date: null, site: null, region_id: null },
      { id: '00000000-0000-4000-8000-0000000000b3', entity_id: '00000000-0000-4000-8000-0000000000c3', state: 'approved', title: 'Late design freeze', category: 'Design', lesson_date: '2026-10-11', lesson: 'Freeze the design before ordering.', what_happened: null, recommendation: 'Gate the order on the freeze.', applied_to: null, source: null, closed_date: null, site: SITE, region_id: 1 },
    ].map((x) => ({ ...x, href: `/registers/lessons_learned?record=${x.id}` }));
    const base = all.filter((x) => (!site || x.site?.id === site) && (!q || `${x.title} ${x.lesson}`.toLowerCase().includes(q)));
    const rows = base.filter((x) => !cat || x.category === cat);
    const labels: Record<string, [string, string]> = { Safety: ['Safety', 'السلامة'], Procurement: ['Procurement', 'المشتريات'], Design: ['Design', 'التصميم'] };
    const categories = Object.keys(labels).map((code) => ({ code, label_en: labels[code]![0], label_ar: labels[code]![1], count: base.filter((x) => x.category === code).length })).filter((c) => c.count > 0);
    const items = rows.slice(offset, offset + 2);
    return HttpResponse.json({ only_approved: true, page_size: 2, total: rows.length, truncated: rows.length > offset + items.length, offset, items, categories });
  }),
  http.get(`${B}/reports/stage-times`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!['pm', 'reviewer'].includes(viewer()?.key ?? '')) return problem(403, 'module_forbidden', 'You cannot use reports');
    const region = new URL(request.url).searchParams.get('region_id');
    return HttpResponse.json({ as_of: '2026-11-28', region_id: region ? Number(region) : null,
      stages: [
        { code: 'MS3', seq: 3, name_en: 'Civil works', name_ar: 'الأعمال المدنية', finished: 22, avg_days: 51.5, p85_days: 80, worst_days: 120, open: 9, open_avg_days: 44, rank: 1 },
        { code: 'MS1', seq: 1, name_en: 'Acquisition', name_ar: 'الاستحواذ', finished: 30, avg_days: 33, p85_days: 55, worst_days: 90, open: 3, open_avg_days: 20, rank: 2 },
      ],
      slowest_sites: [{ site_id: '00000000-0000-4000-8000-000000000001', site_code: 'TRP-0001', region_id: 1, code: 'MS3', name_en: 'Civil works', name_ar: 'الأعمال المدنية', days: 120, open: false }] });
  }),
  http.get(`${B}/reports/site-compare`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const a = q.get('a') ?? '', b = q.get('b') ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(a) || !/^[0-9a-f-]{36}$/i.test(b) || a === b) return invalid('/b');
    const side = (id: string, code: string, approved: number, overdue: number) => ({ id, site_code: code, name: `Site ${code}`, name_ar: `موقع ${code}`, region_id: 1, status: 'in_progress', current_milestone: 'MS3', delivery_scenario: 'greenfield', project_phase: null,
      tasks: { applicable: 20, approved, open: 20 - approved, overdue, worst_delay_days: overdue * 6 } });
    return HttpResponse.json({ as_of: '2026-11-28', a: side(a, 'TRP-0001', 12, 2), b: side(b, 'TRP-0002', 8, 5), stages: [
      { code: 'MS1', seq: 1, name_en: 'Acquisition', name_ar: 'الاستحواذ', a_state: 'done', a_days: 30, a_finished: '2026-09-01', b_state: 'done', b_days: 45, b_finished: '2026-09-20', diff_days: 15 },
      { code: 'MS2', seq: 2, name_en: 'Design', name_ar: 'التصميم', a_state: 'open', a_days: 20, a_finished: null, b_state: 'not_started', b_days: null, b_finished: null, diff_days: null },
    ] });
  }),
  http.get(`${B}/reports/time-in-state`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!['pm', 'reviewer'].includes(viewer()?.key ?? '')) return problem(403, 'module_forbidden', 'You cannot use reports');
    const q = new URL(request.url).searchParams;
    const by = q.get('group_by') ?? 'holder';
    if (!['holder', 'team'].includes(by)) return invalid('/group_by');
    const lv = (visits: number, avg: number) => ({ visits, total_seconds: visits * avg, average_seconds: avg, max_seconds: Math.round(avg * 1.6), working_days: Math.round(visits * avg / DAY) });
    const items = by === 'holder'
      ? [{ holder: staffRef(STAFF.find((s) => s.employee_id === '1204')!), levels: { entry: lv(6, 2.5 * DAY / 1000), approve: lv(4, 0.9 * DAY / 1000) } },
         { holder: staffRef(STAFF.find((s) => s.employee_id === '1102')!), levels: { approve: lv(9, 1.4 * DAY / 1000) } }]
      : [{ team: 'cw', levels: { entry: lv(8, 2.8 * DAY / 1000), approve: lv(7, 1.1 * DAY / 1000) } }, { team: 'te', levels: { entry: lv(5, 1.9 * DAY / 1000), approve: lv(6, 1.6 * DAY / 1000) } }];
    return HttpResponse.json({ group_by: by, items });
  }),

  // ---- X7
  http.get(`${B}/status-updates`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const limit = Number(q.get('limit') ?? 50), scope = q.get('scope'), region = q.get('region_id'), team = q.get('team');
    if (scope && !['region', 'team'].includes(scope)) return invalid('/scope');
    if (region && !/^[1-7]$/.test(region)) return invalid('/region_id');
    const today = tripoliToday();
    const rows = db().x.statuses
      .filter((u) => (!scope || u.scope === scope) && (!region || u.region_id === Number(region)) && (!team || u.team === team))
      .sort((a, b) => (a.week_start < b.week_start ? 1 : a.week_start > b.week_start ? -1 : a.created_at < b.created_at ? 1 : -1))
      .map((u) => ({ ...u, editable: u.author.id === me().id && today <= u.week_end }));
    const from = Number(q.get('cursor') ? atob(q.get('cursor') as string) : 0) || 0;
    return HttpResponse.json({ items: rows.slice(from, from + limit), page: { limit, next_cursor: from + limit < rows.length ? btoa(String(from + limit)) : null } });
  }),
  // Item 12 (0.15.241): the region health board — the current-week region updates, one row per region, missing flag otherwise.
  http.get(`${B}/status-updates/region-health`, () => {
    const g = guard(); if (g) return g;
    const week = weekStartOf(tripoliToday());
    const items = [1, 2, 3, 4, 5, 6, 7].map((region_id) => {
      const u = db().x.statuses
        .filter((x) => x.scope === 'region' && x.region_id === region_id && x.week_start === week)
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
      return u
        ? { region_id, health: u.health, summary: u.summary, author: u.author, updated_at: u.updated_at, missing_update: false }
        : { region_id, health: null, summary: null, author: null, updated_at: null, missing_update: true };
    });
    return HttpResponse.json({ week_start: week, items });
  }),
  http.post(`${B}/status-updates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { scope?: string; region_id?: number; team?: string; health?: string; summary?: string };
    if (!['region', 'team'].includes(b.scope ?? '')) return invalid('/scope');
    if (b.scope === 'region' && !b.region_id) return invalid('/region_id', 'required');
    if (b.scope === 'region' && b.team) return invalid('/team');
    if (b.scope === 'team' && !b.team) return invalid('/team', 'required');
    if (!['on_track', 'at_risk', 'off_track'].includes(b.health ?? '')) return invalid('/health');
    if (!b.summary?.trim() || b.summary.length > 4000) return invalid('/summary');
    if (!isLead() || (viewer()?.key === 'reviewer' && !b.region_id)) return problem(403, 'action_forbidden', 'Only a lead of this region, or a System Admin, writes its status update.');
    const today = tripoliToday();
    const week = weekStartOf(today);
    const end = new Date(`${week}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 6);
    const at = new Date().toISOString();
    const u: StatusUpdate = { id: crypto.randomUUID(), scope: b.scope as 'region', region_id: b.region_id ?? null, team: (b.team as 'cw') ?? null, week_start: week, week_end: end.toISOString().slice(0, 10), health: b.health as 'on_track', summary: b.summary.trim(), author: me(), version: 1, created_at: at, updated_at: at, editable: true };
    db().x.statuses.push(u); save();
    return HttpResponse.json(u, { status: 201, headers: { ETag: '"1"' } });
  }),
  http.patch(`${B}/status-updates/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const u = db().x.statuses.find((x) => x.id === params.id);
    if (!u) return problem(404, 'not_found', 'Not found');
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== u.version) return problem(412, 'precondition_failed', 'The update changed; reload and retry');
    const b = (await request.json()) as { health?: string; summary?: string };
    if (!Object.keys(b).length || Object.keys(b).some((k) => !['health', 'summary'].includes(k))) return invalid('/');
    if (u.author.id !== me().id || !isLead()) return problem(403, 'action_forbidden', 'Only the author edits a status update.');
    if (tripoliToday() > u.week_end) return problem(409, 'invalid_transition', 'The week of this update has ended.');
    if (b.health) { if (!['on_track', 'at_risk', 'off_track'].includes(b.health)) return invalid('/health'); u.health = b.health as 'on_track'; }
    if (b.summary !== undefined) { if (!b.summary.trim() || b.summary.length > 4000) return invalid('/summary'); u.summary = b.summary.trim(); }
    u.version += 1; u.updated_at = new Date().toISOString(); save();
    return HttpResponse.json({ ...u, editable: true }, { headers: { ETag: `"${u.version}"` } });
  }),
  // ---- PMO-04 (0.15.9669): dated resource allocation by hours or percentages, request-and-commit, conflicts and simulation (in memory)
  http.get(`${B}/settings/pmo-workforce`, () => {
    const g = guard(); if (g) return g;
    const j = pmoWorkforceView();
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
  http.put(`${B}/settings/pmo-workforce`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isLead()) return problem(403, 'action_forbidden', 'Only an admin sets workforce planning.');
    const b = (await request.json()) as { enabled?: boolean; horizon_periods?: number; target_utilisation_pct?: number; overload_pct?: number; contractor_share_cap_pct?: number; reason?: string };
    if (typeof b.enabled !== 'boolean' || !Number.isInteger(b.horizon_periods) || (b.reason ?? '').trim().length < 3) return invalid('/enabled');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    Object.assign(pmoWorkforce, { enabled: b.enabled, horizon_periods: b.horizon_periods, target_utilisation_pct: b.target_utilisation_pct, overload_pct: b.overload_pct, contractor_share_cap_pct: b.contractor_share_cap_pct, version: pmoWorkforce.version + 1, updated_at: new Date().toISOString() });
    save();
    const j = pmoWorkforceView();
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
  http.get(`${B}/pmo/workforce`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(pmoWorkforceView());
  }),
  http.post(`${B}/pmo/workforce/plan`, async ({ request }) => {
    const g = guard(); if (g) return g; if (!isLead()) return problem(403, 'action_forbidden', 'Only an admin writes the workforce plan.');
    const b = (await request.json()) as { skill?: string; period?: string; scenario?: string; demand_fte?: number; supply_fte?: number; contractor_fte?: number; succession_ready_fte?: number; reason?: string };
    if (!pmoWorkforce.enabled) return problem(403, 'action_forbidden', 'Workforce planning is off in settings.');
    if (!b.skill?.trim() || !/^\d{4}-\d{2}$/.test(b.period ?? '') || (b.reason ?? '').trim().length < 3) return invalid('/skill');
    const scenario = b.scenario?.trim() || 'base';
    const row = { id: uid(`wf-${scenario}-${b.skill}-${b.period}`), skill: b.skill.trim(), period: b.period!, scenario, demand_fte: b.demand_fte ?? 0, supply_fte: b.supply_fte ?? 0, contractor_fte: b.contractor_fte ?? 0, succession_ready_fte: b.succession_ready_fte ?? 0, updated_at: new Date().toISOString(), updated_by: null };
    const i = pmoWorkforceRows.findIndex((r) => r.scenario === scenario && r.skill === row.skill && r.period === row.period);
    if (i >= 0) pmoWorkforceRows[i] = row; else pmoWorkforceRows.push(row);
    save();
    return HttpResponse.json(pmoWorkforceView());
  }),
  http.post(`${B}/pmo/workforce/plan/:id/delete`, async ({ params, request }) => {
    const g = guard(); if (g) return g; if (!isLead()) return problem(403, 'action_forbidden', 'Only an admin writes the workforce plan.');
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    const i = pmoWorkforceRows.findIndex((r) => r.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    pmoWorkforceRows.splice(i, 1); save();
    return HttpResponse.json(pmoWorkforceView());
  }),
  http.get(`${B}/settings/pmo-reprioritization`, () => {
    const g = guard(); if (g) return g;
    const j = pmoRpView();
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
  http.put(`${B}/settings/pmo-reprioritization`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isLead()) return problem(403, 'action_forbidden', 'Only an admin sets dynamic reprioritization.');
    const b = (await request.json()) as { enabled?: boolean; funding_weight?: number; risk_weight?: number; strategy_weight?: number; min_change_score?: number; max_rank_move?: number; reason?: string };
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return invalid('/enabled');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    Object.assign(pmoReprioritization, { enabled: b.enabled, funding_weight: b.funding_weight, risk_weight: b.risk_weight, strategy_weight: b.strategy_weight, min_change_score: b.min_change_score, max_rank_move: b.max_rank_move, version: pmoReprioritization.version + 1, updated_at: new Date().toISOString() });
    save();
    const j = pmoRpView();
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
  http.get(`${B}/pmo/allocations/reprioritization`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(pmoRpView());
  }),
  http.post(`${B}/pmo/allocations/reprioritization-preview`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { items?: { id: string; current_rank: number; current_score: number; funding_delta_pct: number; risk_delta: number; strategy_delta: number }[] };
    if (!Array.isArray(b.items) || b.items.length === 0) return invalid('/items');
    return HttpResponse.json({ enabled: pmoReprioritization.enabled, applied: false, decision: 'authorized_human', settings: { ...pmoReprioritization }, proposals: pmoRpPropose(b.items) });
  }),
  http.post(`${B}/pmo/allocations/reprioritization-decision`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { items?: { id: string; current_rank: number; current_score: number; funding_delta_pct: number; risk_delta: number; strategy_delta: number }[]; proposer_id?: string; reason?: string; approved_ids?: string[] };
    if (!pmoReprioritization.enabled) return problem(403, 'action_forbidden', 'Dynamic reprioritization is off in settings.');
    if (!Array.isArray(b.items) || !b.proposer_id?.trim() || (b.reason ?? '').trim().length < 3) return invalid('/proposer_id');
    if (b.proposer_id.trim() === me().id) return problem(403, 'action_forbidden', 'The approver must differ from the proposer.');
    const proposals = pmoRpPropose(b.items);
    const known = new Set(proposals.map((p) => p.id));
    const approved = [...new Set(b.approved_ids ?? [])];
    if (approved.some((id) => !known.has(id))) return invalid('/approved_ids');
    const decision: PmoRpDecision = { id: uid(`rp-${Date.now()}`), proposer_id: b.proposer_id.trim(), approver: { id: me().id, display_name: me().display_name, employee_id: me().employee_id ?? null }, status: approved.length ? 'approved_pending_apply' : 'rejected', approved_ids: approved, rejected_ids: proposals.map((p) => p.id).filter((id) => !approved.includes(id)), proposals, reason: b.reason!.trim(), created_at: new Date().toISOString() };
    pmoRpDecisions.unshift(decision); save();
    return HttpResponse.json({ status: decision.status, approved_ids: decision.approved_ids, rejected_ids: decision.rejected_ids, approver_id: me().id, reason: decision.reason, applied: false, next_step: 'existing_commit_doors', proposals, decision_id: decision.id, decisions: pmoRpDecisions });
  }),
  http.get(`${B}/pmo/allocations`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const region = q.get('region_id'), status = q.get('status');
    const items = pmoAllocations.filter((a) => (!region || String(a.region_id) === region) && (!status || a.status === status));
    return HttpResponse.json({ items, can_write: isLead(), settings: pmoAllocSettingsView() });
  }),
  http.get(`${B}/pmo/allocations/export`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const region = q.get('region_id'), status = q.get('status');
    const rows = pmoAllocations.filter((a) => (!region || String(a.region_id) === region) && (!status || a.status === status))
      .map((a) => [a.id, a.site_code, a.region_id, `"${String(a.person_name ?? '').replace(/"/g, '""')}"`, a.skill_code, a.mode, a.hours ?? '', a.pct ?? '', a.start_date, a.end_date, a.status, a.version, a.expired].join(','));
    return new HttpResponse(['id,site_code,region_id,person_name,skill_code,mode,hours,pct,start_date,end_date,status,version,expired', ...rows].join('\n') + '\n',
      { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="pmo-allocations.csv"' } });
  }),
  http.get(`${B}/pmo/allocations/conflicts`, ({ request }) => {
    const g = guard(); if (g) return g;
    const region = new URL(request.url).searchParams.get('region_id');
    return HttpResponse.json({ as_of: tripoliToday(), region_id: region ? Number(region) : null, items: pmoConflicts(region ? Number(region) : null) });
  }),
  http.post(`${B}/pmo/allocations/simulate`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { region_id?: number | null; proposals?: PmoProposal[] };
    if (!Array.isArray(b.proposals)) return invalid('/proposals');
    const errs = pmoProposalErrors(b.proposals);
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    return HttpResponse.json(pmoSimulate(b.proposals, b.region_id ?? null));
  }),
  http.post(`${B}/pmo/allocations/reallocation-preview`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { region_id?: number | null; candidates?: (PmoProposal & { go_live_date: string })[] };
    if (!Array.isArray(b.candidates) || b.candidates.length === 0) return invalid('/candidates');
    const errs = pmoProposalErrors(b.candidates);
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    const sim = pmoSimulate(b.candidates, b.region_id ?? null);
    // The mock settings door owns the toggle; the preview mock stays off unless a test enables it there.
    return HttpResponse.json({ enabled: false, applied: false, decision: 'authorized_human', as_of: sim.as_of, simulation_totals: sim.totals, recommendations: [], metrics: null });
  }),
  http.get(`${B}/pmo/allocation-simulations`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [...pmoSimulations].reverse().map((x) => ({ id: x.id, name: x.name, note: x.note, region_id: x.region_id, version: x.version, proposals: x.proposal_list.length, summary: x.summary, created_by_name: 'Admin', created_at: x.created_at, updated_at: x.updated_at })), can_write: isLead() });
  }),
  http.post(`${B}/pmo/allocation-simulations`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead saves a simulation.');
    const b = (await request.json()) as { name?: string; note?: string | null; region_id?: number | null; proposals?: PmoProposal[] };
    if (!b.name?.trim() || b.name.length > 120) return invalid('/name');
    if (!Array.isArray(b.proposals) || b.proposals.length === 0) return invalid('/proposals', 'required');
    const errs = pmoProposalErrors(b.proposals);
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    const r = pmoSimulate(b.proposals, b.region_id ?? null);
    const now = new Date().toISOString();
    const x = { id: crypto.randomUUID(), name: b.name.trim(), note: b.note ?? null, region_id: b.region_id ?? null, version: 1, summary: { as_of: r.as_of, proposals: r.proposals, people: r.totals.people, over: r.totals.over, tight: r.totals.tight, ok: r.totals.ok }, created_at: now, updated_at: now, proposal_list: b.proposals };
    pmoSimulations.push(x);
    return HttpResponse.json({ id: x.id, version: x.version, summary: x.summary }, { status: 201 });
  }),
  http.get(`${B}/pmo/allocation-simulations/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const x = pmoSimulations.find((y) => y.id === params.id);
    return x ? HttpResponse.json(x) : problem(404, 'not_found', 'Not found');
  }),
  http.put(`${B}/pmo/allocation-simulations/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead saves a simulation.');
    const x = pmoSimulations.find((y) => y.id === params.id);
    if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { name?: string; note?: string | null; region_id?: number | null; proposals?: PmoProposal[]; version?: number };
    if (b.version !== x.version) return problem(412, 'precondition_failed', 'The simulation changed since it was read.');
    if (!b.name?.trim() || !Array.isArray(b.proposals) || b.proposals.length === 0) return invalid('/name');
    const r = pmoSimulate(b.proposals, b.region_id ?? null);
    Object.assign(x, { name: b.name.trim(), note: b.note ?? null, region_id: b.region_id ?? null, version: x.version + 1, updated_at: new Date().toISOString(), proposal_list: b.proposals, summary: { as_of: r.as_of, proposals: r.proposals, people: r.totals.people, over: r.totals.over, tight: r.totals.tight, ok: r.totals.ok } });
    return HttpResponse.json({ id: x.id, version: x.version, summary: x.summary });
  }),
  http.delete(`${B}/pmo/allocation-simulations/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead hides a simulation.');
    const i = pmoSimulations.findIndex((y) => y.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    pmoSimulations.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/pmo/allocations/skills/:person_id/:skill`, ({ params }) => {
    const g = guard(); if (g) return g;
    const skill = String(params.skill);
    const personId = String(params.person_id);
    const codes = capacityPlan().skills.map((x) => x.code);
    const name = capacityPlan().skills.find((x) => x.code === skill)?.name_en ?? null;
    const eligibility = pmoQualification(personId, skill);
    return HttpResponse.json({ person_id: personId, person_name: null, employee_no: null, skill_code: skill, skill_name: name, in_plan: codes.includes(skill),
      competencies: [{ competency: skill, level: eligibility.level, assessed_date: '2026-01-01', expiry_date: eligibility.valid_until, expired: eligibility.status === 'expired', certificate_code: eligibility.evidence_ref ? 'civil_cert' : null, evidence_ref: eligibility.evidence_ref }],
      direct_match: true, best_level: eligibility.level, eligibility,
      waivers: pmoWaivers.filter((w) => w.person_id === personId && w.skill_code === skill && w.status === 'active'),
      expiry_warning: eligibility.status === 'expiring_soon',
      alternatives: personId === uid('1004') ? [] : [{ person_id: uid('1004'), person_name: 'Layla Mansour', level: 'Advanced', valid_until: '2027-01-15', certificate_code: 'civil_cert', evidence_ref: 'doc:layla' }] });
  }),
  http.get(`${B}/pmo/allocations/qualification-gaps`, () => {
    const g = guard(); if (g) return g;
    const rows = [
      { ...pmoQualification(uid('1003'), 'civil'), person_id: uid('1003'), person_name: 'Omar Khalid', skill_code: 'civil' },
      { ...pmoQualification(uid('1004'), 'civil'), person_id: uid('1004'), person_name: 'Layla Mansour', skill_code: 'civil' },
    ].map((r) => ({ person_id: r.person_id, person_name: r.person_name, skill_code: r.skill_code, status: r.status, valid_until: r.valid_until, critical: true, level: r.level, min_level: r.min_level, warning: r.warning, blocked: r.blocked, waiver_until: r.waiver?.valid_until ?? null, warnings: r.warnings, errors: r.errors }));
    const gaps = rows.filter((r) => ['expired', 'missing', 'below_min_level', 'certificate_missing', 'evidence_missing', 'expiry_missing'].includes(r.status));
    return HttpResponse.json({ as_of: tripoliToday(), end_date: tripoliToday(), mode: 'warn',
      requirements: pmoAllocSettingsView().critical_skill_requirements, rows,
      report: { total: rows.length, eligible: rows.length - gaps.length, waived: rows.filter((r) => ['waived','exempt'].includes(r.status)).length,
        gaps, expiring_soon: rows.filter((r) => r.status === 'expiring_soon'),
        by_skill: { civil: { total: rows.length, gaps: gaps.length, expiring_soon: rows.filter((r) => r.status === 'expiring_soon').length } }, triggers: [] },
      summary: { total: rows.length, gaps, expiring_soon: rows.filter((r) => r.status === 'expiring_soon') },
      gaps: gaps.map((r) => ({ ...r, renewal_due: r.valid_until,
        alternatives: [{ person_id: uid('1004'), person_name: 'Layla Mansour', level: 'Advanced', valid_until: '2027-01-15' }] })) });
  }),
  http.get(`${B}/pmo/allocations/qualification-waivers`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: pmoWaivers, enabled: true, max_days: 366 });
  }),
  http.post(`${B}/pmo/allocations/qualification-waivers`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a System Admin approves a waiver.');
    const b = (await request.json()) as { person_id?: string; skill_code?: string; authority?: string; valid_from?: string; valid_until?: string; reason?: string };
    if (!b.person_id || !b.skill_code || !b.valid_from || !b.valid_until || b.valid_until < b.valid_from) return invalid('/valid_until');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    if (b.person_id === me().id) return problem(403, 'action_forbidden', 'A waiver is never approved for oneself.');
    const now = new Date().toISOString();
    const w: PmoWaiverRow = { id: crypto.randomUUID(), person_id: b.person_id, person_name: null, skill_code: b.skill_code, authority: b.authority ?? 'steering_board', valid_from: b.valid_from, valid_until: b.valid_until, reason: b.reason!.trim(), status: 'active', approved_by: me().id, approved_by_name: me().display_name, version: 1, created_at: now, updated_at: now };
    pmoWaivers.push(w); save();
    return HttpResponse.json(w, { status: 201 });
  }),
  http.post(`${B}/pmo/allocations/qualification-waivers/:id/revoke`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const w = pmoWaivers.find((y) => y.id === params.id);
    if (!w) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { version?: number; reason?: string };
    if (b.version !== w.version) return problem(412, 'precondition_failed', 'The waiver changed since it was read.');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    w.status = 'revoked'; w.version += 1; w.updated_at = new Date().toISOString(); save();
    return HttpResponse.json(w);
  }),
  http.get(`${B}/pmo/allocations/qualification-exemptions`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: pmoWaivers });
  }),
  http.post(`${B}/pmo/allocations/qualification-exemptions`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { person_id?: string; skill_code?: string; authority?: string; valid_from?: string; valid_until?: string; reason?: string };
    if (!b.person_id || !b.skill_code || !b.valid_from || !b.valid_until || b.valid_until < b.valid_from) return invalid('/valid_until');
    if (!['executive_sponsor', 'steering_board'].includes(b.authority ?? '')) return invalid('/authority');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    const now = new Date().toISOString();
    const w: PmoWaiverRow = { id: crypto.randomUUID(), person_id: b.person_id, person_name: null, skill_code: b.skill_code, authority: b.authority, valid_from: b.valid_from, valid_until: b.valid_until, reason: b.reason!.trim(), status: 'active', approved_by: me().id, approved_by_name: me().display_name, version: 1, created_at: now, updated_at: now };
    pmoWaivers.push(w); save();
    return HttpResponse.json(w, { status: 201 });
  }),
  http.post(`${B}/pmo/allocations/qualification-exemptions/:id/revoke`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const w = pmoWaivers.find((y) => y.id === params.id);
    if (!w) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    w.status = 'revoked'; w.version += 1; w.updated_at = new Date().toISOString(); save();
    return HttpResponse.json(w);
  }),
  http.post(`${B}/pmo/allocations`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead requests capacity.');
    const b = (await request.json()) as PmoProposal & { note?: string | null };
    const errs = pmoProposalErrors([b]);
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    if (!capacityPlan().skills.some((x) => x.code === b.skill_code)) return invalid('/skill_code');
    const now = new Date().toISOString();
    const x: PmoAllocRow = { id: crypto.randomUUID(), site_id: b.site_id, site_code: 'TR101', region_id: 1, person_id: b.person_id ?? null, person_name: b.person_name ?? null, skill_code: b.skill_code, skill_name: capacityPlan().skills.find((y) => y.code === b.skill_code)?.name_en ?? b.skill_code, mode: b.mode, hours: b.mode === 'hours' ? b.hours ?? null : null, pct: b.mode === 'percentages' ? b.pct ?? null : null, start_date: b.start_date, end_date: b.end_date, status: 'requested', note: b.note ?? null, decision_reason: null, version: 1, requested_by_id: me().id, requested_by_name: me().display_name, decided_by_name: null, decided_at: null, created_at: now, updated_at: now, expired: false };
    pmoAllocations.push(x);
    const would = pmoConflicts(null, { person_id: x.person_id, person_name: x.person_name, mode: x.mode, hours: x.hours, pct: x.pct, start_date: x.start_date, end_date: x.end_date });
    const qualification = x.person_id ? pmoQualification(x.person_id, x.skill_code) : null;
    return HttpResponse.json({ id: x.id, version: 1, status: 'requested', would_conflict: would, qualification, qualification_warning: qualification?.warning ?? false }, { status: 201 });
  }),
  http.get(`${B}/pmo/allocations/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const x = pmoAllocations.find((y) => y.id === params.id);
    return x ? HttpResponse.json(x) : problem(404, 'not_found', 'Not found');
  }),
  http.post(`${B}/pmo/allocations/:id/commit`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = pmoAllocations.find((y) => y.id === params.id);
    if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { version?: number; reason?: string };
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead commits an allocation.');
    if (x.requested_by_id === me().id) return problem(403, 'action_forbidden', 'The requester cannot commit an own request.');
    if (b.version !== x.version) return problem(412, 'precondition_failed', 'The allocation changed since it was read.');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    if (x.status !== 'requested') return problem(409, 'invalid_transition', 'Only a requested allocation is committed.');
    // pmo_alloc_commit refuses only when the request's own person is over-allocated: another person's conflict must not block this commit.
    const over = pmoConflicts(null, { person_id: x.person_id, person_name: x.person_name, mode: x.mode, hours: x.hours, pct: x.pct, start_date: x.start_date, end_date: x.end_date })
      .filter((r) => (x.person_id !== null && r.person_id === x.person_id) || (x.person_id === null && r.person_name === x.person_name));
    if (over.length) return problem(422, 'validation_failed', 'Over-allocated weeks remain; resolve the conflict first.', { errors: [{ path: '/commit', code: 'conflict_over_allocated', message: 'Over-allocated weeks remain.' }] });
    x.status = 'committed'; x.decision_reason = b.reason!.trim(); x.decided_by_name = me().display_name; x.decided_at = new Date().toISOString(); x.version += 1; x.updated_at = new Date().toISOString(); save();
    return HttpResponse.json(x);
  }),
  http.post(`${B}/pmo/allocations/:id/release`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = pmoAllocations.find((y) => y.id === params.id);
    if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { version?: number; reason?: string };
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead releases an allocation.');
    if (b.version !== x.version) return problem(412, 'precondition_failed', 'The allocation changed since it was read.');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    if (x.status !== 'committed') return problem(409, 'invalid_transition', 'Only a committed allocation is released.');
    x.status = 'released'; x.decision_reason = b.reason!.trim(); x.decided_by_name = me().display_name; x.decided_at = new Date().toISOString(); x.version += 1; x.updated_at = new Date().toISOString(); save();
    return HttpResponse.json(x);
  }),
  http.post(`${B}/pmo/allocations/:id/cancel`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = pmoAllocations.find((y) => y.id === params.id);
    if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { version?: number; reason?: string };
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead cancels an allocation.');
    if (b.version !== x.version) return problem(412, 'precondition_failed', 'The allocation changed since it was read.');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    if (x.status !== 'requested') return problem(409, 'invalid_transition', 'Only a requested allocation is cancelled.');
    x.status = 'cancelled'; x.decision_reason = b.reason!.trim(); x.decided_by_name = me().display_name; x.decided_at = new Date().toISOString(); x.version += 1; x.updated_at = new Date().toISOString(); save();
    return HttpResponse.json(x);
  }),
  http.post(`${B}/pmo/allocations/:id/resolve`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = pmoAllocations.find((y) => y.id === params.id);
    if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { version?: number; action?: string; start_date?: string | null; end_date?: string | null; hours?: number | null; pct?: number | null; person_name?: string | null; reason?: string };
    if (!isLead()) return problem(403, 'action_forbidden', 'Only a lead resolves an allocation.');
    if (b.version !== x.version) return problem(412, 'precondition_failed', 'The allocation changed since it was read.');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    if (!['move', 'reduce', 'reassign'].includes(b.action ?? '')) return invalid('/action');
    if (x.status !== 'requested' && x.status !== 'committed') return problem(409, 'invalid_transition', 'Only a requested or committed allocation is resolved.');
    const next = { ...x };
    if (b.action === 'move') { if (!b.start_date || !b.end_date || b.end_date < b.start_date) return invalid('/end_date'); next.start_date = b.start_date; next.end_date = b.end_date; }
    if (b.action === 'reduce') { if (x.mode === 'hours' && !(b.hours && b.hours > 0)) return invalid('/hours'); if (x.mode === 'percentages' && !(b.pct && b.pct >= 1 && b.pct <= 100)) return invalid('/pct'); next.hours = x.mode === 'hours' ? b.hours ?? null : null; next.pct = x.mode === 'percentages' ? b.pct ?? null : null; }
    if (b.action === 'reassign') { if (!b.person_name?.trim()) return invalid('/person_id'); next.person_id = null; next.person_name = b.person_name.trim(); }
    if (x.status === 'committed') {
      const over = pmoConflicts(null, { person_id: next.person_id, person_name: next.person_name, mode: next.mode, hours: next.hours, pct: next.pct, start_date: next.start_date, end_date: next.end_date }, x.id);
      if (over.length) return problem(422, 'validation_failed', 'Over-allocated weeks remain after this resolve.', { errors: [{ path: '/resolve', code: 'conflict_over_allocated', message: 'Over-allocated weeks remain.' }] });
    }
    Object.assign(x, next, { decision_reason: b.reason!.trim(), decided_by_name: me().display_name, decided_at: new Date().toISOString(), version: x.version + 1, updated_at: new Date().toISOString() }); save();
    return HttpResponse.json(x);
  }),

];

