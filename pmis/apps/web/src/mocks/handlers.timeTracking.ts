// MSW handlers of ENG-12 (time tracking and weekly timesheets). Synthetic tasks and one person's week; the rules the server will enforce are mirrored here:
// minutes are whole and 0 to the daily maximum, a submitted or approved week is locked, one running timer per person. Mock only until the tables are approved.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { TIME_TRACKING_SEED, type TimeEntry, type TimeTask, type TimeWeek, type UiTimeTracking, weekDays } from '@/api/timeTracking';
import { guard, problem } from './handlers';
import { getUiFeaturesSection } from './handlers.settings';

const B = API_BASE;
const TASKS: TimeTask[] = [
  { id: 'a1000000-0000-4000-8000-000000000001', code: 'TR101-B5', title: 'CW start (synthetic)' },
  { id: 'a1000000-0000-4000-8000-000000000002', code: 'TR102-B9', title: 'MOS review (synthetic)' },
  { id: 'a1000000-0000-4000-8000-000000000003', code: 'BG009-D2', title: 'TE installation (synthetic)' },
];
interface Week { state: TimeWeek['state']; note: string | null }
const weeks = new Map<string, Week>();
const entries = new Map<string, TimeEntry>();
const timer = null;
const teamWeeks: { person_id: string; display_name: string; week_start: string; state: 'submitted' | 'approved' | 'returned'; minutes: number }[] = [
  { person_id: 'b2000000-0000-4000-8000-000000000001', display_name: 'Demo Person A', week_start: '2026-11-28', state: 'submitted', minutes: 1860 },
  { person_id: 'b2000000-0000-4000-8000-000000000002', display_name: 'Demo Person B', week_start: '2026-11-28', state: 'submitted', minutes: 2100 },
];

const cfg = (): UiTimeTracking => ({ ...TIME_TRACKING_SEED, ...(getUiFeaturesSection('time_tracking') as Partial<UiTimeTracking> | undefined) });
const weekOf = (day: string) => [...weeks.keys()].find((s) => weekDays(s).includes(day));
const off = () => problem(404, 'not_found', 'Time tracking is switched off');

export function resetTimeTrackingMock() { weeks.clear(); entries.clear(); }

export const timeTrackingHandlers = [
  http.get(`${B}/time/week`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const start = new URL(request.url).searchParams.get('start') ?? '';
    const days = weekDays(start);
    const w = weeks.get(start) ?? { state: 'open' as const, note: null };
    const body: TimeWeek = { week_start: start, state: w.state, note: w.note, tasks: TASKS, entries: [...entries.values()].filter((e) => days.includes(e.day)), timer };
    return HttpResponse.json(body);
  }),
  http.put(`${B}/time/entries`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = cfg(); if (!c.enabled) return off();
    const b = (await request.json()) as { task_id: string; day: string; minutes: number; note?: string; billable?: boolean };
    if (!TASKS.some((t) => t.id === b.task_id)) return problem(404, 'not_found', 'Unknown task');
    if (!Number.isInteger(b.minutes) || b.minutes < 0) return problem(422, 'validation_failed', 'Minutes must be a whole number', { errors: [{ path: '/minutes', code: 'invalid' }] });
    const sum = [...entries.values()].filter((e) => e.day === b.day && e.task_id !== b.task_id).reduce((a, e) => a + e.minutes, 0) + b.minutes;
    if (sum > c.max_hours_per_day * 60) return problem(422, 'validation_failed', 'More than the daily maximum', { errors: [{ path: '/minutes', code: 'max_per_day' }] });
    if (c.require_note && b.minutes > 0 && !(b.note ?? '').trim()) return problem(422, 'validation_failed', 'A note is required', { errors: [{ path: '/note', code: 'required' }] });
    const start = weekOf(b.day); const w = start ? weeks.get(start) : undefined;
    if (w && (w.state === 'submitted' || w.state === 'approved')) return problem(409, 'week_locked', 'The week is locked');
    const key = `${b.task_id}|${b.day}`;
    if (b.minutes === 0) { entries.delete(key); return HttpResponse.json({ task_id: b.task_id, day: b.day, minutes: 0, note: null, billable: false }); }
    const e: TimeEntry = { task_id: b.task_id, day: b.day, minutes: b.minutes, note: b.note?.trim() || null, billable: c.billable_flag ? !!b.billable : false };
    entries.set(key, e);
    return HttpResponse.json(e);
  }),
  http.post(`${B}/time/week/submit`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    const { week_start } = (await request.json()) as { week_start: string };
    const days = weekDays(week_start);
    if (![...entries.values()].some((e) => days.includes(e.day))) return problem(422, 'validation_failed', 'Nothing to submit', { errors: [{ path: '/week_start', code: 'empty_week' }] });
    weeks.set(week_start, { state: 'submitted', note: null });
    return HttpResponse.json({ week_start, state: 'submitted', note: null, tasks: TASKS, entries: [...entries.values()].filter((e) => days.includes(e.day)), timer } satisfies TimeWeek);
  }),
  http.get(`${B}/time/team`, () => {
    const g = guard(); if (g) return g;
    if (!cfg().enabled) return off();
    return HttpResponse.json({ items: [...teamWeeks] });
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
