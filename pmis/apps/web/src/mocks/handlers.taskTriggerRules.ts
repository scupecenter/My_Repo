// MSW handlers for the task trigger rules (contract 0.15.4088, migration 4088): the list with its pickers, add, edit and the dry run. Every rule starts switched off; the dry run writes nothing. Synthetic data only.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { TaskTriggerRuleInput, TaskTriggerRulePreview, TaskTriggerRulesData } from '@/api/settings';
import { tripoliToday } from '@/lib/today';
import { guard, problem } from './handlers';

const B = API_BASE;
type Rule = TaskTriggerRulesData['rules'][number];
let seq = 1;
let rules: Rule[] = [];
export const resetMockTaskTriggerRules = () => { rules = []; seq = 1; };
const TASK_DEFS: TaskTriggerRulesData['task_defs'] = [{ id: '00000000-0000-4000-8000-0000000000a1', code: 'TD-001', name_en: 'Site survey', name_ar: null }];
const EVENTS = ['task_completed', 'task_overdue'];
const ACTIONS = ['notify', 'open_task', 'open_record'];

const check = (b: TaskTriggerRuleInput) => {
  const errors: { path: string; code: string }[] = [];
  if (!EVENTS.includes(b.event_kind)) errors.push({ path: '/event_kind', code: 'invalid' });
  if (!ACTIONS.includes(b.action_kind)) errors.push({ path: '/action_kind', code: 'invalid' });
  if (String(b.reason ?? '').trim().length < 3) errors.push({ path: '/reason', code: 'required' });
  return errors.length ? problem(422, 'validation_failed', 'Validation failed', { errors }) : null;
};
const toRule = (id: string, b: TaskTriggerRuleInput, prev?: Rule): Rule => ({
  id, event_kind: b.event_kind, action_kind: b.action_kind, task_def_id: b.task_def_id ?? null,
  task_def: TASK_DEFS.find((d) => d.id === b.task_def_id)?.code ?? null, target_register: b.target_register ?? null,
  record_type: b.record_type ?? '', map: b.map ?? [], audience: b.audience ?? 'holder', message: b.message ?? '', daily_cap: b.daily_cap ?? 50,
  enabled: prev ? (b.enabled ?? prev.enabled) : false, rev: (prev?.rev ?? 0) + 1, fired: prev?.fired ?? 0,
});

export const taskTriggerRuleHandlers = [
  http.get(`${B}/settings/task-trigger-rules`, () => {
    const g = guard(); if (g) return g;
    const body: TaskTriggerRulesData = { task_defs: TASK_DEFS, registers: [], from_fields: [], rules };
    return HttpResponse.json(body);
  }),
  http.post(`${B}/settings/task-trigger-rules`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as TaskTriggerRuleInput; const e = check(b); if (e) return e;
    const id = `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;
    rules = [...rules, toRule(id, b)];
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.put(`${B}/settings/task-trigger-rules/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const prev = rules.find((r) => r.id === params.id);
    if (!prev) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as TaskTriggerRuleInput; const e = check(b); if (e) return e;
    rules = rules.map((r) => (r.id === prev.id ? toRule(prev.id, b, prev) : r));
    return HttpResponse.json({ id: prev.id });
  }),
  http.post(`${B}/settings/task-trigger-rules/:id/preview`, () => {
    const g = guard(); if (g) return g;
    const body: TaskTriggerRulePreview = { dry_run: true, total: 1, items: [{ task_def: 'TD-001', due_date: tripoliToday(), state: 'open', already_fired: false }], note: 'Nothing was written.' };
    return HttpResponse.json(body);
  }),
];
