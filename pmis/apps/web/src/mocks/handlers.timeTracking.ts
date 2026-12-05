// MSW handlers of ENG-12 (time tracking and weekly timesheets). Synthetic tasks and one person's week; the rules the server will enforce are mirrored here:
// minutes are whole and 0 to the daily maximum, a submitted or approved week is locked, one running timer per person. Mock only until the tables are approved.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { TIME_TRACKING_SEED, type TimeEntry, type TimeTask, type TimeWeek, type UiTimeTracking, weekDays } from '@/api/timeTracking';
import { guard, problem } from './handlers';
import { db, save } from './db';
import { getUiFeaturesSection } from './handlers.settings';

const B = API_BASE;
const TASKS: TimeTask[] = [
  { id: 'a1000000-0000-4000-8000-000000000001', code: 'TR101-B5', title: 'CW start (synthetic)' },
  { id: 'a1000000-0000-4000-8000-000000000002', code: 'TR102-B9', title: 'MOS review (synthetic)' },
  { id: 'a1000000-0000-4000-8000-000000000003', code: 'BG009-D2', title: 'TE installation (synthetic)' },
];
interface Week { state: TimeWeek['state']; note: string | null }
const weeks = () => db().time12.weeks as Record<string, Week>;
const entries = () => db().time12.entries;
const timer = () => db().time12.timer;
const teamWeeks: { person_id: string; display_name: string; week_start: string; state: 'submitted' | 'approved' | 'returned'; minutes: number }[] = [
  { person_id: 'b2000000-0000-4000-8000-000000000001', display_name: 'Demo Person A', week_start: '2026-11-28', state: 'submitted', minutes: 1860 },
  { person_id: 'b2000000-0000-4000-8000-000000000002', display_name: 'Demo Person B', week_start: '2026-11-28', state: 'submitted', minutes: 2100 },
];

const cfg = (): UiTimeTracking => ({ ...TIME_TRACKING_SEED, ...(getUiFeaturesSection('time_tracking') as Partial<UiTimeTracking> | undefined) });
const weekOf = (day: string) => Object.keys(weeks()).find((s) => weekDays(s).includes(day));
const off = () => problem(404, 'not_found', 'Time tracking is switched off');

export function resetTimeTrackingMock() { const t = db().time12; t.weeks = {}; t.entries = {}; t.timer = null; save(); }

export const timeTrackingHandlers = [
  http.get(`${B}/time/week`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const start = new URL(request.url).searchParams.get('start') ?? '';
    const days = weekDays(start);
    const w = weeks()[start] ?? { state: 'open' as const, note: null };
    const body: TimeWeek = { week_start: start, state: w.state, note: w.note, tasks: TASKS, entries: Object.values(entries()).filter((e) => days.includes(e.day)), timer: timer() };
    return HttpResponse.json(body);
  }),
  http.put(`${B}/time/entries`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = cfg(); if (!c.enabled) return off();
    const b = (await request.json()) as { task_id: string; day: string; minutes: number; note?: string; billable?: boolean };
    if (!TASKS.some((t) => t.id === b.task_id)) return problem(404, 'not_found', 'Unknown task');
    if (!Number.isInteger(b.minutes) || b.minutes < 0) return problem(422, 'validation_failed', 'Minutes must be a whole number', { errors: [{ path: '/minutes', code: 'invalid' }] });
    const sum = Object.values(entries()).filter((e) => e.day === b.day && e.task_id !== b.task_id).reduce((a, e) => a + e.minutes, 0) + b.minutes;
    if (sum > c.max_hours_per_day * 60) return problem(422, 'validation_failed', 'More than the daily maximum', { errors: [{ path: '/minutes', code: 'max_per_day' }] });
    if (c.require_note && b.minutes > 0 && !(b.note ?? '').trim()) return problem(422, 'validation_failed', 'A note is required', { errors: [{ path: '/note', code: 'required' }] });
    const start = weekOf(b.day); const w = start ? weeks()[start] : undefined;
    if (w && (w.state === 'submitted' || w.state === 'approved')) return problem(409, 'week_locked', 'The week is locked');
    const key = `${b.task_id}|${b.day}`;
    if (b.minutes === 0) { delete entries()[key]; save(); return HttpResponse.json({ task_id: b.task_id, day: b.day, minutes: 0, note: null, billable: false }); }
    const e: TimeEntry = { task_id: b.task_id, day: b.day, minutes: b.minutes, note: b.note?.trim() || null, billable: c.billable_flag ? !!b.billable : false };
    entries()[key] = e;
    save();
    return HttpResponse.json(e);
  }),
  http.post(`${B}/time/week/submit`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const { week_start } = (await request.json()) as { week_start: string };
    const days = weekDays(week_start);
    if (!Object.values(entries()).some((e) => days.includes(e.day))) return problem(422, 'validation_failed', 'Nothing to submit', { errors: [{ path: '/week_start', code: 'empty_week' }] });
    weeks()[week_start] = { state: 'submitted', note: null };
    save();
    return HttpResponse.json({ week_start, state: 'submitted', note: null, tasks: TASKS, entries: Object.values(entries()).filter((e) => days.includes(e.day)), timer: timer() } satisfies TimeWeek);
  }),
  http.post(`${B}/time/timer/start`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = cfg(); if (!c.enabled || !c.allow_timer) return off();
    const b = (await request.json()) as { task_id: string; note?: string };
    if (!TASKS.some((t) => t.id === b.task_id)) return problem(404, 'not_found', 'Unknown task');
    if (timer()) return problem(409, 'timer_running', 'A timer is already running. Stop it first.');
    db().time12.timer = { task_id: b.task_id, started_at: new Date().toISOString() };
    save();
    return HttpResponse.json({ id: 'timer' }, { status: 201 });
  }),
  http.post(`${B}/time/timer/stop`, () => {
    const g = guard(); if (g) return g;
    const c = cfg(); if (!c.enabled) return off();
    const run = timer(); if (!run) return problem(404, 'timer_not_running', 'No timer is running.');
    const minutes = Math.max(1, Math.round((Date.now() - Date.parse(run.started_at)) / 60_000));
    const day = run.started_at.slice(0, 10);
    const key = `${run.task_id}|${day}`;
    const prev = entries()[key];
    const other = Object.values(entries()).filter((e) => e.day === day && `${e.task_id}|${e.day}` !== key).reduce((a, e) => a + e.minutes, 0);
    const add = Math.max(1, Math.min(minutes, Math.max(c.max_hours_per_day * 60 - other - (prev?.minutes ?? 0), 1)));
    entries()[key] = { task_id: run.task_id, day, minutes: (prev?.minutes ?? 0) + add, note: prev?.note ?? null, billable: false };
    db().time12.timer = null;
    save();
    return HttpResponse.json({ stopped: true });
  }),
  http.get(`${B}/time/team`, () => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    return HttpResponse.json({ items: [...teamWeeks] });
  }),
  // 0.15.1520 (WH-16 follow-ups): suggestions (items 8), per-person load (2), per-task totals (3), the dashboard card (4) and the CSV export (5).
  http.get(`${B}/time/week/suggestions`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const start = new URL(request.url).searchParams.get('start') ?? '';
    return HttpResponse.json({ week_start: start, items: [{ id: 'a1000000-0000-4000-8000-000000000009', code: 'TR103-C1', title: 'Suggested task (synthetic)', reasons: ['touched', 'planned'] }] });
  }),
  http.get(`${B}/time/load`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const u = new URL(request.url).searchParams;
    const byPerson = new Map<string, number>();
    for (const e of entries.values()) byPerson.set('me', (byPerson.get('me') ?? 0) + e.minutes);
    return HttpResponse.json({ from: u.get('from'), to: u.get('to'), items: [...byPerson.entries()].map(([person_id, minutes]) => ({ person_id, display_name: 'Demo Person A', minutes })) });
  }),
  http.get(`${B}/time/task/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const mine = [...entries.values()].filter((e) => e.task_id === params.id);
    const total = mine.reduce((a, e) => a + e.minutes, 0);
    return HttpResponse.json({ task_id: params.id, total_minutes: total, my_minutes: total, entries: mine });
  }),
  http.get(`${B}/time/card`, () => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return HttpResponse.json({ enabled: false });
    const days = [...entries.values()].map((e) => ({ day: e.day, minutes: e.minutes }));
    return HttpResponse.json({ enabled: true, week_start: days[0]?.day ?? null, days, total_minutes: days.reduce((a, x) => a + x.minutes, 0) });
  }),
  http.get(`${B}/time/week/export`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const start = new URL(request.url).searchParams.get('start') ?? '';
    const days = weekDays(start);
    const lines = [['task', 'task_name', 'day', 'hours', 'minutes', 'note', 'billable'],
      ...[...entries.values()].filter((e) => days.includes(e.day)).map((e) => [TASKS.find((x) => x.id === e.task_id)?.code ?? '', '', e.day, (e.minutes / 60).toFixed(2), String(e.minutes), e.note ?? '', e.billable ? 'yes' : 'no'])];
    return new HttpResponse(lines.map((l) => l.join(',')).join('\r\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="timesheet-${start}.csv"` } });
  }),
  http.post(`${B}/time/week/decide`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const b = (await request.json()) as { person_id: string; week_start: string; approve: boolean; note?: string };
    const row = teamWeeks.find((r) => r.person_id === b.person_id && r.week_start === b.week_start && r.state === 'submitted');
    if (!row) return problem(404, 'not_found', 'No such submitted week');
    if (!b.approve && !(b.note ?? '').trim()) return problem(422, 'validation_failed', 'Say why the week is returned', { errors: [{ path: '/note', code: 'required' }] });
    row.state = b.approve ? 'approved' : 'returned';
    return HttpResponse.json({ person_id: b.person_id, week_start: b.week_start, state: row.state });
  }),
];
