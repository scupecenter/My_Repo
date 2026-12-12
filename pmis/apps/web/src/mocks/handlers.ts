import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { Problem } from '@/api/types';
import { uid } from './ids';
import { ACCOUNTS, STAFF, approvalsFor, canAct, cred, db, meBody, save, sessionBody, skipPath, stepUpValid, tfLabel, timingFilter, toApproval, toDetail, toSummary, viewer, type MockTask } from './db';
import { touch } from './sites';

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

/** C5-12 (0.15.10550 / 0.15.10551): the mock My Day pins and box order, per signed-in viewer. */
type MyDayMockPin = {
  kind: string; ref_id: string; source_box: string; position: number; resolved: boolean;
  reason: string | null; label: string | null; link: string | null; state: string | null; level_kind: string | null;
};
const myDayPinsMemory = { key: '', pins: [] as MyDayMockPin[], box_order: [] as string[] };
function myDayPinsStore() {
  const key = viewer()?.key ?? '';
  if (myDayPinsMemory.key !== key) { myDayPinsMemory.key = key; myDayPinsMemory.pins = []; myDayPinsMemory.box_order = []; }
  return myDayPinsMemory;
}
function myDayPrefsStore() { return myDayPinsStore(); }
function myDayPinsState() {
  const s = myDayPinsStore();
  const limit = (db().cfg.uiFeatures?.sections as Record<string, { pins_limit?: number }> | undefined)?.my_day?.pins_limit ?? 20;
  return { pins: s.pins, pins_limit: limit, count: s.pins.length };
}
function myDayMockPin(kind: string, refId: string, sourceBox: string): MyDayMockPin | null {
  const base = { kind, ref_id: refId, source_box: sourceBox, position: 0, resolved: true, reason: null as string | null, label: null as string | null, link: null as string | null, state: null as string | null, level_kind: null as string | null };
  if (kind === 'task') {
    const t = find(refId);
    if (!t) return null;
    return { ...base, label: `${t.site_code} ${t.task_code} · ${t.name_en}`, link: '/my-work', state: t.state };
  }
  if (kind === 'approval') {
    const t = find(refId);
    if (!t || (t.state !== 'in_review' && t.state !== 'in_approval')) return null;
    return { ...base, label: `${t.site_code} ${t.task_code} · ${t.name_en}`, link: '/approvals', state: t.state, level_kind: t.level_kind === 'approve' ? 'approve' : 'review' };
  }
  if (kind === 'notification') {
    const n = db().notifications.find((x) => x.id === refId);
    if (!n) return null;
    return { ...base, label: n.title, link: n.link ?? '/inbox' };
  }
  return null;
}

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

  // C5-12 (0.15.10550 / 0.15.10551): the caller's My Day pins and box order (in-memory in the mock,
  // reset when the signed-in viewer changes). Task/approval pins resolve against the mock tasks,
  // notification pins against the mock notifications; the other kinds have no mock source and answer
  // 422 at add, like an unresolvable target on the server.
  http.get(`${B}/me/day/pins`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(myDayPinsState());
  }),
  http.post(`${B}/me/day/pins`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const body = await request.json() as { op?: string; kind?: string; ref_id?: string; source_box?: string; pins?: { kind: string; ref_id: string }[] };
    const s = myDayPinsStore();
    const limit = (db().cfg.uiFeatures?.sections as Record<string, { pins_limit?: number }> | undefined)?.my_day?.pins_limit ?? 20;
    if (body.op === 'add') {
      const key = `${body.kind}:${body.ref_id}`;
      if (!s.pins.some((p) => `${p.kind}:${p.ref_id}` === key)) {
        const pin = myDayMockPin(body.kind ?? '', body.ref_id ?? '', body.source_box ?? '');
        if (!pin) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/ref_id', code: 'not_found', message: 'That item is gone or not visible to you.' }] });
        if (s.pins.length >= limit) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/pins', code: 'too_many', message: `At most ${limit} pins in My Day. Unpin one first.` }] });
        s.pins.push({ ...pin, position: s.pins.length });
      }
    } else if (body.op === 'remove') {
      s.pins = s.pins.filter((p) => !(p.kind === body.kind && p.ref_id === body.ref_id));
      s.pins.forEach((p, i) => { p.position = i; });
    } else if (body.op === 'reorder') {
      const want = body.pins ?? [];
      const have = new Set(s.pins.map((p) => `${p.kind}:${p.ref_id}`));
      if (want.length !== s.pins.length || want.some((p) => !have.has(`${p.kind}:${p.ref_id}`))) {
        return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/pins', code: 'invalid', message: 'The new order must hold exactly the pins you have now.' }] });
      }
      const byKey = new Map(s.pins.map((p) => [`${p.kind}:${p.ref_id}`, p]));
      s.pins = want.map((p, i) => ({ ...byKey.get(`${p.kind}:${p.ref_id}`)!, position: i }));
    } else {
      return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/op', code: 'invalid', message: 'op is add, remove or reorder.' }] });
    }
    return HttpResponse.json(myDayPinsState());
  }),
  http.get(`${B}/me/day/prefs`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ box_order: myDayPrefsStore().box_order });
  }),
  http.put(`${B}/me/day/prefs`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const body = await request.json() as { box_order?: unknown };
    const order = body.box_order;
    const keys = ['late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'meetings', 'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations'];
    if (!Array.isArray(order) || order.length > keys.length || order.some((k) => typeof k !== 'string' || !keys.includes(k)) || new Set(order).size !== order.length) {
      return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/box_order', code: 'invalid', message: 'box_order is the eleven box keys, each once.' }] });
    }
    myDayPrefsStore().box_order = [...order] as string[];
    return HttpResponse.json({ box_order: myDayPrefsStore().box_order });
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
