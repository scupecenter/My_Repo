// MSW handlers of the personal record templates (contract 0.15.621). Like the real API: only the caller's own, names unique per register among the active ones,
// at most 30 per register, plain values only, hidden and never deleted. The state is per mock database and per viewer.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { RecordTemplate } from '@/api/recordTemplates';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';
import { isAdmin } from './handlers.auth';

const B = API_BASE;
type Row = RecordTemplate & { owner: string; is_active: boolean };
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const owner = () => viewer()?.key ?? 'anon';
const dto = (r: Row): RecordTemplate => ({ id: r.id, register_key: r.register_key, name: r.name, record_type: r.record_type, data: r.data, created_at: r.created_at });
const bad = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });
const plain = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

type Shared = { id: string; register_key: string; name: string; record_type: string | null; data: RecordTemplate['data']; shared: true; updated_at: string; is_active: boolean };
const shStates = new WeakMap<Db, Shared[]>();
const SH = (): Shared[] => { const d = db(); let s = shStates.get(d); if (!s) { s = []; shStates.set(d, s); } return s; };
const sharedOn = () => (db().cfg.uiFeatures?.sections as { shared_templates?: { enabled?: boolean } } | undefined)?.shared_templates?.enabled === true;
const sdto = ({ is_active: _a, ...r }: Shared) => r;
const needReason = (r: unknown) => (typeof r === 'string' && r.trim().length >= 3 ? null : bad('/reason'));

export const recordTemplateHandlers = [
  // ENG-9b: shared templates (contract 0.15.1457). Empty while the setting is off; save and hide are for administrators with a reason.
  http.get(`${B}/record-templates/shared`, ({ request }) => {
    const g = guard(); if (g) return g;
    const key = new URL(request.url).searchParams.get('register_key') ?? '';
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    return HttpResponse.json({ items: sharedOn() ? SH().filter((r) => r.is_active && r.register_key === key).sort((a, b) => a.name.localeCompare(b.name)).map(sdto) : [] });
  }),
  http.post(`${B}/record-templates/shared`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json()) as { id?: string; register_key?: string; name?: string; record_type?: string | null; data?: Record<string, unknown>; reason?: string };
    const r0 = needReason(b.reason); if (r0) return r0;
    const name = (b.name ?? '').trim();
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!name || name.length > 60) return bad('/name');
    if (!b.data || typeof b.data !== 'object' || !Object.values(b.data).every(plain)) return bad('/data');
    const act = SH().filter((r) => r.is_active && r.register_key === b.register_key);
    if (act.some((r) => r.id !== b.id && r.name.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
    const now = new Date().toISOString();
    const cur = b.id ? SH().find((r) => r.id === b.id && r.is_active) : undefined;
    if (b.id && !cur) return problem(404, 'not_found', 'Not found');
    if (!cur && act.length >= 50) return bad('/name');
    if (cur) { cur.name = name; cur.record_type = b.record_type ?? null; cur.data = b.data as RecordTemplate['data']; cur.updated_at = now; return HttpResponse.json(sdto(cur), { status: 201 }); }
    const r: Shared = { id: `00000000-0000-4000-b000-${String(++seq).padStart(12, '0')}`, register_key: b.register_key, name, record_type: b.record_type ?? null, data: b.data as RecordTemplate['data'], shared: true, updated_at: now, is_active: true };
    SH().push(r);
    return HttpResponse.json(sdto(r), { status: 201 });
  }),
  http.post(`${B}/record-templates/shared/:id/archive`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.recordTemplates.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { reason?: string };
    const r0 = needReason(b.reason); if (r0) return r0;
    const r = SH().find((x) => x.id === String(params.id) && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    r.is_active = false;
    return HttpResponse.json(sdto(r));
  }),
  http.get(`${B}/record-templates`, ({ request }) => {
    const g = guard(); if (g) return g;
    const key = new URL(request.url).searchParams.get('register_key') ?? '';
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    return HttpResponse.json({ items: S().filter((r) => r.owner === owner() && r.is_active && r.register_key === key).sort((a, b) => a.name.localeCompare(b.name)).map(dto) });
  }),
  http.post(`${B}/record-templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { register_key?: string; name?: string; record_type?: string | null; data?: Record<string, unknown> };
    const name = (b.name ?? '').trim();
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!name || name.length > 60) return bad('/name');
    if (!b.data || typeof b.data !== 'object' || !Object.values(b.data).every(plain)) return bad('/data');
    const mine = S().filter((r) => r.owner === owner() && r.is_active && r.register_key === b.register_key);
    if (mine.length >= 30) return bad('/name');
    if (mine.some((r) => r.name.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
    const r: Row = { id: `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`, register_key: b.register_key, name, record_type: b.record_type ?? null, data: b.data as RecordTemplate['data'], created_at: new Date().toISOString(), owner: owner(), is_active: true };
    S().push(r);
    return HttpResponse.json(dto(r), { status: 201 });
  }),
  http.post(`${B}/record-templates/:id/archive`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    r.is_active = false;
    return HttpResponse.json(dto(r));
  }),
];
