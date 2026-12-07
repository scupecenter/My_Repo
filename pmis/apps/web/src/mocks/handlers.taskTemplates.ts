// MSW handlers of the reusable task templates (FT-21, contract 0.15.4261). Like the real API: only the caller's own, names unique per task code
// among the active ones, at most 30 per task code, hidden and never deleted. Applying writes through the mock task (values and planned date on the
// task, labels into the checklist state of handlers.dashboard). The state is per mock database and per viewer.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { TaskTemplate, TaskTemplateApplyResult } from '@/api/taskTemplates';
import type { TaskDetail } from '@/api/types';
import { db, toDetail, viewer, type Db } from './db';
import { taskChecklistAdd, taskChecklistLabels } from './handlers.dashboard';
import { find, guard, problem } from './handlers';

const B = API_BASE;
type Row = TaskTemplate & { owner: string; is_active: boolean };
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const owner = () => viewer()?.key ?? 'anon';
const dto = (r: Row): TaskTemplate => ({ id: r.id, task_code: r.task_code, name: r.name, description: r.description, checklist: r.checklist, planned_date: r.planned_date, created_at: r.created_at });
const bad = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });

export const taskTemplateHandlers = [
  http.get(`${B}/task-templates`, ({ request }) => {
    const g = guard(); if (g) return g;
    const code = new URL(request.url).searchParams.get('task_code') ?? '';
    if (!/^[A-Z0-9][A-Z0-9_-]{0,40}$/.test(code)) return bad('/task_code');
    return HttpResponse.json({ items: S().filter((r) => r.owner === owner() && r.is_active && r.task_code === code).sort((a, b) => a.name.localeCompare(b.name)).map(dto) });
  }),
  http.post(`${B}/task-templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { task_id?: string; name?: string };
    const name = (b.name ?? '').trim();
    if (!name || name.length > 60) return bad('/name');
    const t = b.task_id ? find(b.task_id) : undefined;
    if (!t) return problem(404, 'not_found', 'Task not found');
    const mine = S().filter((r) => r.owner === owner() && r.is_active && r.task_code === t.task_code);
    if (mine.length >= 30) return bad('/name');
    if (mine.some((r) => r.name.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
    const r: Row = { id: `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`, task_code: t.task_code, name,
      description: (t as { values?: Record<string, unknown> }).values ?? {}, checklist: taskChecklistLabels(t.id), planned_date: t.planned_date ?? null,
      created_at: new Date().toISOString(), owner: owner(), is_active: true };
    S().push(r);
    return HttpResponse.json(dto(r), { status: 201 });
  }),
  http.post(`${B}/task-templates/:id/apply`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const tpl = S().find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!tpl) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { task_id?: string; include?: { description?: boolean; checklist?: boolean; dates?: boolean } };
    const t = b.task_id ? find(b.task_id) : undefined;
    if (!t) return problem(404, 'not_found', 'Task not found');
    if (tpl.task_code !== t.task_code) return bad('/task_id');
    const inc = { description: b.include?.description ?? true, checklist: b.include?.checklist ?? true, dates: b.include?.dates ?? true };
    const applied = { description: false, checklist: 0, dates: false };
    if (inc.description && Object.keys(tpl.description).length > 0) { (t as { values?: Record<string, unknown> }).values = { ...((t as { values?: Record<string, unknown> }).values ?? {}), ...tpl.description }; applied.description = true; }
    if (inc.dates && tpl.planned_date) { t.planned_date = tpl.planned_date; applied.dates = true; }
    if (inc.checklist) for (const label of tpl.checklist) { const before = taskChecklistLabels(t.id).length; taskChecklistAdd(t.id, label); if (taskChecklistLabels(t.id).length > before) applied.checklist += 1; }
    const result: TaskTemplateApplyResult = { task: toDetail(t) as TaskDetail, applied };
    return HttpResponse.json(result);
  }),
  http.post(`${B}/task-templates/:id/archive`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    r.is_active = false;
    return HttpResponse.json(dto(r));
  }),
];
