import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { db, stepUpValid, viewer } from './db';
import { guard, problem, stepUp } from './handlers';
import { uid } from './ids';

/** FT-28/29/30 (4285) in the mock server: sprints, items, backlog, report, daily series, velocity and the settings, in memory. Rules follow the real doors. */
const B = API_BASE;
type Status = 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done';
type Sprint = { id: string; name: string; goal: string | null; region_id: number; starts_on: string; ends_on: string; status: 'planned' | 'active' | 'completed' | 'cancelled'; capacity_points: number | null; started_at: string | null; completed_at: string | null; created_at: string; updated_at: string; version: number };
type Item = { id: string; sprint_id: string; task_id: string; points: number; status: Status; removed: boolean; added_at: string };
type Ev = { item_id: string; at: string; status: Status; points: number; present: boolean; kind: 'added' | 'removed' | 'status' | 'points' };
const sprints: Sprint[] = [];
const items: Item[] = [];
const events: Ev[] = [];
export const agileCfg = { enabled: true, default_length_days: 14, max_length_days: 30, allow_scope_change_after_start: true, velocity_window: 6, version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null };

type MockTaskRow = { id: string; site_id?: string; site_code: string; region_id: number; task_code: string; name_en: string; state: string; due_date?: string | null };
const tasks = (): MockTaskRow[] => [...db().tasks, ...db().extra] as unknown as MockTaskRow[];
const isAdmin = () => viewer()?.key === 'pm';
const fields = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid' }] });
const sprintJson = (s: Sprint) => {
  const live = items.filter((i) => i.sprint_id === s.id && !i.removed);
  return { ...s, created_by: uid('9999'), items: live.length, scope_points: live.reduce((a, i) => a + i.points, 0), done_points: live.filter((i) => i.status === 'done').reduce((a, i) => a + i.points, 0) };
};
const find = (id: string) => sprints.find((s) => s.id === id);
const day = (d: string | Date) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);
const log = (i: Item, kind: Ev['kind']) => { events.push({ item_id: i.id, at: new Date().toISOString(), status: i.status, points: i.points, present: !i.removed, kind }); };
const itemJson = (i: Item) => {
  const t = tasks().find((x) => x.id === i.task_id);
  return { id: i.id, task_id: i.task_id, points: i.points, status: i.status, site_code: t?.site_code ?? '', site_name: null, task_code: t?.task_code ?? '', task_name: t?.name_en ?? '', task_state: t?.state ?? 'open', due_date: t?.due_date ?? null, added_at: i.added_at };
};
const live = (id: string) => items.filter((i) => i.sprint_id === id && !i.removed);

export const agileHandlers = [
  http.get(`${B}/agile/hybrid/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false, default_mode: 'hybrid', modes: ['waterfall', 'agile', 'hybrid'], cadences: ['weekly', 'biweekly', 'monthly', 'quarterly'], require_gate_review: true, allow_mode_change: true, hybrid_gate_sprint_mapping: [] }, version: 1, updated_at: null }); }),
  http.put(`${B}/agile/hybrid/settings`, async ({ request }) => { const g = guard(); if (g) return g; if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only'); const b = await request.json() as { settings?: object; reason?: string; version?: number }; if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ settings: b.settings, version: (b.version ?? 1) + 1, updated_at: new Date().toISOString() }); }),
  http.get(`${B}/settings/agile`, () => { const g = guard(); if (g) return g; const j = { ...agileCfg, can_edit: isAdmin() }; return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } }); }),
  http.put(`${B}/settings/agile`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.agile.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as Record<string, unknown>;
    const n = (k: string, lo: number, hi: number) => typeof b[k] === 'number' && Number.isInteger(b[k]) && (b[k] as number) >= lo && (b[k] as number) <= hi;
    if (typeof b.enabled !== 'boolean') return fields('/enabled');
    if (typeof b.allow_scope_change_after_start !== 'boolean') return fields('/allow_scope_change_after_start');
    if (!n('default_length_days', 1, 60)) return fields('/default_length_days');
    if (!n('max_length_days', 1, 90) || (b.default_length_days as number) > (b.max_length_days as number)) return fields('/max_length_days');
    if (!n('velocity_window', 1, 24)) return fields('/velocity_window');
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return fields('/reason');
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== agileCfg.version) return problem(412, 'precondition_failed', 'Changed by someone else; reload');
    if (!stepUpValid()) return stepUp();
    const keys = ['enabled', 'default_length_days', 'max_length_days', 'allow_scope_change_after_start', 'velocity_window'] as const;
    if (keys.every((k) => (agileCfg as Record<string, unknown>)[k] === b[k])) return problem(409, 'invalid_transition', 'These are already the sprint settings in force.');
    const v = viewer()!;
    Object.assign(agileCfg, Object.fromEntries(keys.map((k) => [k, b[k]])), { version: agileCfg.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name } });
    const j = { ...agileCfg, can_edit: true };
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
  http.get(`${B}/agile/sprints`, ({ request }) => {
    const g = guard(); if (g) return g;
    const r = new URL(request.url).searchParams.get('region_id');
    return HttpResponse.json({ items: sprints.filter((s) => !r || s.region_id === Number(r)).map(sprintJson).reverse() });
  }),
  http.post(`${B}/agile/sprints`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.agile.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { name?: string; goal?: string; region_id?: number; starts_on?: string; ends_on?: string; capacity_points?: number; reason?: string };
    if (!agileCfg.enabled) return problem(422, 'validation_failed', 'Sprints are switched off in Settings.');
    if (!b.name?.trim() || b.name.length > 120) return fields('/name');
    if (!b.region_id || !b.starts_on || !b.ends_on) return fields('/starts_on');
    if ((b.reason ?? '').trim().length < 3) return fields('/reason');
    const len = (Date.parse(b.ends_on) - Date.parse(b.starts_on)) / 86_400_000 + 1;
    if (!(len >= 1) || len > agileCfg.max_length_days) return problem(422, 'validation_failed', 'The sprint length is outside the settings limit.');
    const now = new Date().toISOString();
    const s: Sprint = { id: crypto.randomUUID(), name: b.name.trim(), goal: b.goal?.trim() || null, region_id: b.region_id, starts_on: b.starts_on, ends_on: b.ends_on, status: 'planned', capacity_points: b.capacity_points ?? null, started_at: null, completed_at: null, created_at: now, updated_at: now, version: 1 };
    sprints.push(s);
    return HttpResponse.json(sprintJson(s), { status: 201 });
  }),
  http.get(`${B}/agile/sprints/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const s = find(params.id as string); if (!s) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({ sprint: sprintJson(s), items: live(s.id).map(itemJson) });
  }),
  http.patch(`${B}/agile/sprints/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const s = find(params.id as string); if (!s) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.agile.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as Partial<Sprint> & { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields('/reason');
    Object.assign(s, { ...(b.name ? { name: b.name } : {}), ...(b.goal !== undefined ? { goal: b.goal } : {}), ...(b.starts_on ? { starts_on: b.starts_on } : {}), ...(b.ends_on ? { ends_on: b.ends_on } : {}), ...(b.capacity_points !== undefined ? { capacity_points: b.capacity_points } : {}), version: s.version + 1 });
    return HttpResponse.json(sprintJson(s));
  }),
  http.post(`${B}/agile/sprints/:id/transition`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const s = find(params.id as string); if (!s) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.agile.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { to?: string; reason?: string };
    if ((b.reason ?? '').trim().length < 3 || !['active', 'completed', 'cancelled'].includes(b.to ?? '')) return fields('/to');
    const ok = (s.status === 'planned' && ['active', 'cancelled'].includes(b.to!)) || (s.status === 'active' && ['completed', 'cancelled'].includes(b.to!));
    if (!ok) return problem(409, 'invalid_transition', 'That sprint move is not allowed.');
    if (b.to === 'active' && sprints.some((x) => x.region_id === s.region_id && x.status === 'active' && x.id !== s.id)) return problem(409, 'conflict', 'Another sprint is already active in this region.');
    s.status = b.to as Sprint['status']; s.version += 1; s.updated_at = new Date().toISOString();
    if (b.to === 'active') s.started_at = s.updated_at;
    if (b.to === 'completed') s.completed_at = s.updated_at;
    return HttpResponse.json(sprintJson(s));
  }),
  http.get(`${B}/agile/backlog`, ({ request }) => {
    const g = guard(); if (g) return g;
    const r = Number(new URL(request.url).searchParams.get('region_id'));
    if (!(r >= 1)) return fields('/region_id');
    const taken = new Set(items.filter((i) => !i.removed).map((i) => i.task_id));
    const rows = tasks().filter((t) => t.region_id === r && ['open', 'entry', 'in_review', 'in_approval'].includes(t.state) && !taken.has(t.id))
      .map((t) => ({ task_id: t.id, site_code: t.site_code, site_name: null, task_code: t.task_code, task_name: t.name_en, state: t.state, due_date: t.due_date ?? null }));
    return HttpResponse.json({ items: rows.slice(0, 100) });
  }),
  http.post(`${B}/agile/sprints/:id/items`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const s = find(params.id as string); if (!s) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.agile.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { task_id?: string; points?: number; reason?: string };
    if ((b.reason ?? '').trim().length < 3 || !b.task_id || !(b.points && b.points >= 1 && b.points <= 100)) return fields('/points');
    if (!['planned', 'active'].includes(s.status)) return problem(409, 'invalid_transition', 'Items join a planned or active sprint only.');
    if (s.status === 'active' && !agileCfg.allow_scope_change_after_start) return problem(409, 'invalid_transition', 'Scope changes after the start are switched off in Settings.');
    const t = tasks().find((x) => x.id === b.task_id); if (!t) return problem(404, 'not_found', 'Not found');
    if (t.region_id !== s.region_id) return fields('/task_id');
    if (items.some((i) => i.task_id === t.id && !i.removed)) return problem(409, 'conflict', 'The task is already in a sprint.');
    const status: Status = t.state === 'approved' ? 'done' : ['in_review', 'in_approval'].includes(t.state) ? 'in_review' : 'todo';
    const i: Item = { id: crypto.randomUUID(), sprint_id: s.id, task_id: t.id, points: b.points, status, removed: false, added_at: new Date().toISOString() };
    items.push(i); log(i, 'added');
    return HttpResponse.json({ id: i.id, sprint_id: s.id, task_id: t.id, points: i.points, status: i.status }, { status: 201 });
  }),
  http.patch(`${B}/agile/sprint-items/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const i = items.find((x) => x.id === params.id && !x.removed); if (!i) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.agile.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { status?: Status; points?: number; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields('/reason');
    if (b.status === undefined && b.points === undefined) return fields('/status');
    if (b.status !== undefined && !['todo', 'in_progress', 'in_review', 'blocked', 'done'].includes(b.status)) return fields('/status');
    if (b.points !== undefined && !(b.points >= 1 && b.points <= 100)) return fields('/points');
    const kind: Ev['kind'] = b.status !== undefined && b.status !== i.status ? 'status' : 'points';
    if (b.status) i.status = b.status;
    if (b.points) i.points = b.points;
    log(i, kind);
    return HttpResponse.json({ id: i.id, sprint_id: i.sprint_id, task_id: i.task_id, points: i.points, status: i.status });
  }),
  http.delete(`${B}/agile/sprint-items/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const i = items.find((x) => x.id === params.id && !x.removed); if (!i) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.agile.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields('/reason');
    const s = find(i.sprint_id);
    if (s?.status === 'active' && !agileCfg.allow_scope_change_after_start) return problem(409, 'invalid_transition', 'Scope changes after the start are switched off in Settings.');
    i.removed = true; log(i, 'removed');
    return HttpResponse.json({ id: i.id, removed: true });
  }),
  http.get(`${B}/agile/sprints/:id/report`, ({ params }) => {
    const g = guard(); if (g) return g;
    const s = find(params.id as string); if (!s) return problem(404, 'not_found', 'Not found');
    const l = live(s.id); const scope = l.reduce((a, i) => a + i.points, 0); const done = l.filter((i) => i.status === 'done').reduce((a, i) => a + i.points, 0);
    const start = s.started_at ?? new Date().toISOString();
    const mine = events.filter((e) => items.find((i) => i.id === e.item_id)?.sprint_id === s.id);
    const last = new Map<string, Ev>(); for (const e of mine.filter((x) => x.at <= start)) last.set(e.item_id, e);
    const committed = [...last.values()].filter((e) => e.present).reduce((a, e) => a + e.points, 0);
    const after = (k: Ev['kind']) => mine.filter((e) => e.kind === k && s.started_at && e.at > s.started_at).reduce((a, e) => a + e.points, 0);
    const byStatus: Record<string, { items: number; points: number }> = {};
    for (const i of l) { const x = (byStatus[i.status] ??= { items: 0, points: 0 }); x.items += 1; x.points += i.points; }
    return HttpResponse.json({ sprint: sprintJson(s), committed_points: committed, scope_points: scope, done_points: done, remaining_points: scope - done, completion_pct: scope ? Math.round((done / scope) * 1000) / 10 : 0,
      done_items: l.filter((i) => i.status === 'done').length, carried_over_items: s.status === 'completed' ? l.filter((i) => i.status !== 'done').length : 0, scope_added_points: after('added'), scope_removed_points: after('removed'), by_status: byStatus });
  }),
  http.get(`${B}/agile/sprints/:id/series`, ({ params }) => {
    const g = guard(); if (g) return g;
    const s = find(params.id as string); if (!s) return problem(404, 'not_found', 'Not found');
    const lastDay = [s.ends_on, day(s.completed_at ?? new Date()), day(new Date())].sort()[0]! < s.starts_on ? s.starts_on : [s.ends_on, day(s.completed_at ?? new Date())].sort()[0]!;
    const mine = events.filter((e) => items.find((i) => i.id === e.item_id)?.sprint_id === s.id);
    const days: Record<string, unknown>[] = [];
    for (let d = s.starts_on; d <= lastDay && days.length < 120; d = day(new Date(Date.parse(d) + 86_400_000))) {
      const last = new Map<string, Ev>(); for (const e of mine.filter((x) => day(x.at) <= d)) last.set(e.item_id, e);
      const rows = [...last.values()].filter((e) => e.present);
      const sum = (f: (e: Ev) => boolean) => rows.filter(f).reduce((a, e) => a + e.points, 0);
      const cnt = (st: Status) => rows.filter((e) => e.status === st).length;
      days.push({ date: d, scope_points: sum(() => true), done_points: sum((e) => e.status === 'done'), remaining_points: sum((e) => e.status !== 'done'), todo: cnt('todo'), in_progress: cnt('in_progress'), in_review: cnt('in_review'), blocked: cnt('blocked'), done: cnt('done') });
    }
    return HttpResponse.json({ sprint_id: s.id, days });
  }),
  http.get(`${B}/agile/velocity`, ({ request }) => {
    const g = guard(); if (g) return g;
    const r = Number(new URL(request.url).searchParams.get('region_id'));
    if (!(r >= 1)) return fields('/region_id');
    const rows = sprints.filter((s) => s.region_id === r && s.status === 'completed').sort((a, b) => b.ends_on.localeCompare(a.ends_on)).slice(0, agileCfg.velocity_window).reverse().map((s) => {
      const l = live(s.id);
      return { sprint_id: s.id, name: s.name, starts_on: s.starts_on, ends_on: s.ends_on, done_points: l.filter((i) => i.status === 'done').reduce((a, i) => a + i.points, 0), done_items: l.filter((i) => i.status === 'done').length, scope_points: l.reduce((a, i) => a + i.points, 0) };
    });
    const avg = rows.length ? Math.round((rows.reduce((a, x) => a + x.done_points, 0) / rows.length) * 10) / 10 : 0;
    return HttpResponse.json({ region_id: r, window: agileCfg.velocity_window, average_done_points: avg, sprints: rows });
  }),
];
