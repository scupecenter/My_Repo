import { http, HttpResponse, type RequestHandler } from 'msw';
import { API_BASE as B } from '@/api/client';
import { stepUpValid, viewer } from './db';
import { guard, problem, stepUp } from './handlers';

/**
 * Contract 0.15.1116 and 0.15.1117 (FR-6 step 3): the record locks of the catalogue kinds. The switch `locks.records` is off by default; only the
 * System Admin (account `pm`) may change it or a lock, with a reason and a step-up, as the server decides. State lives in memory for the session.
 */
const KINDS = ['site', 'company', 'task', 'snag', 'document'];
const COLUMNS: Record<string, string[]> = { site: ['name', 'status'], company: ['name', 'status'], task: ['status', 'due_date'], snag: ['status', 'severity'], document: ['status'] };
const st = { enabled: false, excluded: [] as string[], version: 0, updated_at: null as string | null };
const locks = new Map<string, { reason: string; locked_at: string }>();
const colLocks: { kind: string; column: string; reason: string; locked_at: string }[] = [];
const isAdmin = () => viewer()?.key === 'pm';
const setting = () => ({ enabled: st.enabled, excluded_kinds: st.excluded, kinds: KINDS, version: st.version, updated_at: st.updated_at, updated_by: null });
const reasonOk = (r: unknown) => typeof r === 'string' && r.trim().length >= 3;
const noReason = () => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required', message: 'A reason of at least 3 characters.' }] });

export const recordLocksHandlers: RequestHandler[] = [
  http.get(`${B}/settings/record-locks`, () => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'System Admin only.');
    return HttpResponse.json(setting(), { headers: { ETag: `"${st.version}"` } });
  }),
  http.put(`${B}/settings/record-locks`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'System Admin only.');
    const b = (await request.json()) as { enabled?: boolean; excluded_kinds?: string[]; reason?: string };
    if (!reasonOk(b.reason)) return noReason();
    if (!stepUpValid()) return stepUp();
    st.enabled = b.enabled === true; st.excluded = b.excluded_kinds ?? []; st.version += 1; st.updated_at = new Date().toISOString();
    return HttpResponse.json(setting(), { headers: { ETag: `"${st.version}"` } });
  }),
  http.get(`${B}/entities/:kind/:id/lock`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'System Admin only.');
    const kind = params.kind as string;
    if (!KINDS.includes(kind)) return problem(404, 'not_found', 'Unknown kind');
    const l = locks.get(`${kind}:${params.id}`);
    return HttpResponse.json({ enabled: st.enabled && !st.excluded.includes(kind), locked: !!l, ...(l ? { reason: l.reason, locked_at: l.locked_at, locked_by: null } : {}) });
  }),
  http.put(`${B}/entities/:kind/:id/lock`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'System Admin only.');
    const kind = params.kind as string, key = `${kind}:${params.id}`;
    if (!KINDS.includes(kind)) return problem(404, 'not_found', 'Unknown kind');
    if (!st.enabled || st.excluded.includes(kind)) return problem(409, 'feature_off', 'Record locks are switched off in Settings.');
    const b = (await request.json()) as { locked?: boolean; reason?: string };
    if (!reasonOk(b.reason)) return noReason();
    if (!stepUpValid()) return stepUp();
    if (b.locked === !!locks.get(key)) return problem(409, 'invalid_transition', 'The record is already in that state.');
    if (b.locked) locks.set(key, { reason: b.reason as string, locked_at: new Date().toISOString() }); else locks.delete(key);
    const l = locks.get(key);
    return HttpResponse.json({ enabled: true, locked: !!l, ...(l ? { reason: l.reason, locked_at: l.locked_at, locked_by: null } : {}) });
  }),
  http.get(`${B}/settings/record-locks/columns`, () => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'System Admin only.');
    return HttpResponse.json({ locks: colLocks.map((c) => ({ kind: c.kind, column: c.column, reason: c.reason, locked_at: c.locked_at, locked_by: null })), columns: COLUMNS });
  }),
  http.put(`${B}/settings/record-locks/columns`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'System Admin only.');
    const b = (await request.json()) as { kind?: string; column?: string; locked?: boolean; reason?: string };
    if (!b.kind || !COLUMNS[b.kind] || !b.column || !COLUMNS[b.kind]!.includes(b.column)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/column', code: 'unknown_column', message: 'Not a lockable column.' }] });
    if (!reasonOk(b.reason)) return noReason();
    if (!st.enabled) return problem(409, 'feature_off', 'Record locks are switched off in Settings.');
    if (!stepUpValid()) return stepUp();
    const i = colLocks.findIndex((c) => c.kind === b.kind && c.column === b.column);
    if (b.locked === (i >= 0)) return problem(409, 'invalid_transition', b.locked ? 'This column is already locked.' : 'This column is not locked.');
    if (b.locked && i < 0) colLocks.push({ kind: b.kind, column: b.column, reason: b.reason as string, locked_at: new Date().toISOString() });
    if (!b.locked && i >= 0) colLocks.splice(i, 1);
    return HttpResponse.json({ locks: colLocks.map((c) => ({ kind: c.kind, column: c.column, reason: c.reason, locked_at: c.locked_at, locked_by: null })), columns: COLUMNS });
  }),
];
