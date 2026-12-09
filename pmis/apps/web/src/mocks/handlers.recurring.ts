// MSW handlers of the recurring tasks (contract 0.15.4265, FT-04). Like the real API: one rule per task (409 on a second), a new rule needs `If-Match: *`, a change
// needs the rule's version, a reason of 3+ characters on every write, and "reset now" is 409 while the task is still open. Every task starts as approved.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { RecurringRule } from '@/api/recurringTasks';
import { db, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type State = { rules: RecurringRule[]; open: Set<string> };
const states = new WeakMap<Db, State>();
const S = (): State => { const d = db(); let s = states.get(d); if (!s) { s = { rules: [], open: new Set() }; states.set(d, s); } return s; };
let seq = 0;
const rid = () => `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`;
const today = () => new Date().toISOString().slice(0, 10);
const bad = (path: string, message: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message }] });
type In = { task_id: string; frequency: 'daily' | 'weekly' | 'monthly'; interval: number; weekdays?: number[]; day_of_month?: number; next_run_at: string; active: boolean; reason?: string };
const check = (b: In) => {
  if (!b.reason || b.reason.trim().length < 3) return bad('/reason', 'A reason of at least 3 characters.');
  if (!['daily', 'weekly', 'monthly'].includes(b.frequency)) return bad('/frequency', 'daily, weekly or monthly.');
  if (!Number.isInteger(b.interval) || b.interval < 1 || b.interval > 30) return bad('/interval', '1 to 30.');
  if (b.frequency === 'weekly' && !b.weekdays?.length) return bad('/weekdays', 'Weekly needs at least one weekday.');
  if (b.frequency === 'monthly' && !b.day_of_month) return bad('/day_of_month', 'Monthly needs a day of the month.');
  if (!b.next_run_at || b.next_run_at < today()) return bad('/next_run_at', 'The next run is today or later.');
  return null;
};
const advance = (r: RecurringRule): string => {
  const d = new Date(`${r.next_run_at}T00:00:00Z`);
  if (r.frequency === 'daily') d.setUTCDate(d.getUTCDate() + r.interval);
  else if (r.frequency === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * r.interval);
  else d.setUTCMonth(d.getUTCMonth() + r.interval);
  return d.toISOString().slice(0, 10);
};
const view = (r: RecurringRule): RecurringRule => ({ ...r, task_state: S().open.has(r.task_id) ? 'open' : 'approved' });

export const recurringHandlers = [
  http.get(`${B}/recurring-tasks`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: S().rules.map(view) }); }),
  http.post(`${B}/recurring-tasks`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (request.headers.get('if-match') !== '*') return problem(428, 'precondition_required', 'Send If-Match.');
    const b = (await request.json()) as In;
    const e = check(b); if (e) return e;
    if (S().rules.some((r) => r.task_id === b.task_id)) return problem(409, 'conflict', 'This task already has a recurrence rule.');
    const r: RecurringRule = { id: rid(), task_id: b.task_id, frequency: b.frequency, interval: b.interval, weekdays: b.frequency === 'weekly' ? b.weekdays ?? [] : null, day_of_month: b.frequency === 'monthly' ? b.day_of_month ?? null : null,
      anchor_date: b.next_run_at, next_run_at: b.next_run_at, last_run_at: null, cycles: 0, active: b.active, version: 1 };
    S().rules.push(r);
    return HttpResponse.json(view(r), { status: 201 });
  }),
  http.put(`${B}/recurring-tasks/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = S().rules.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'Not found');
    if (request.headers.get('if-match') !== `"${r.version}"`) return problem(409, 'conflict', 'This rule changed. Reload and try again.');
    const b = (await request.json()) as In;
    const e = check(b); if (e) return e;
    Object.assign(r, { frequency: b.frequency, interval: b.interval, weekdays: b.frequency === 'weekly' ? b.weekdays ?? [] : null, day_of_month: b.frequency === 'monthly' ? b.day_of_month ?? null : null, next_run_at: b.next_run_at, active: b.active, version: r.version + 1 });
    return HttpResponse.json(view(r));
  }),
  http.delete(`${B}/recurring-tasks/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return bad('/reason', 'A reason of at least 3 characters.');
    const i = S().rules.findIndex((x) => x.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    S().rules.splice(i, 1);
    return HttpResponse.json({ deleted: true, id: params.id });
  }),
  http.post(`${B}/recurring-tasks/:id/run`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().rules.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'Not found');
    if (!r.active) return problem(409, 'conflict', 'This rule is switched off.');
    if (S().open.has(r.task_id)) return problem(409, 'conflict', 'The task is not finished yet: only an approved, skipped or n/a task resets.');
    S().open.add(r.task_id);
    r.next_run_at = advance(r); r.cycles += 1; r.last_run_at = today(); r.version += 1;
    return HttpResponse.json({ id: r.id, task_id: r.task_id, task_state: 'open', next_run_at: r.next_run_at, cycles: r.cycles });
  }),
];
