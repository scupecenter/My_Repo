// MSW handlers of the personal record templates (contract 0.15.621). Like the real API: only the caller's own, names unique per register among the active ones,
// at most 30 per register, plain values only, hidden and never deleted. The state is per mock database and per viewer.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { RecordTemplate } from '@/api/recordTemplates';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Row = RecordTemplate & { owner: string; is_active: boolean; is_default: boolean; default_record_type: string | null; use_count: number };
type ProjectDefault = { register_key: string; record_type: string | null; data: Record<string, unknown>; set_by: string | null; updated_at: string };
const projStates = new WeakMap<Db, Map<string, ProjectDefault>>();
const P = (): Map<string, ProjectDefault> => { const d = db(); let s = projStates.get(d); if (!s) { s = new Map(); projStates.set(d, s); } return s; };
/** Migration 10501 (C5-3): portfolio defaults, keyed register + scope ('' = register-wide). */
type PortfolioDefault = ProjectDefault & { scope: 'register' | 'record_type'; inherited: true };
const portStates = new WeakMap<Db, Map<string, PortfolioDefault>>();
const PF = (): Map<string, PortfolioDefault> => { const d = db(); let s = portStates.get(d); if (!s) { s = new Map(); portStates.set(d, s); } return s; };
const portKey = (register: string, type: string | null) => `${register}|${type ?? ''}`;
const portfolioFor = (register: string, type: string | null): PortfolioDefault | null =>
  (type ? PF().get(portKey(register, type)) : undefined) ?? PF().get(portKey(register, null)) ?? null;
/** Migration 10031 (M5-3): the mock admin is a viewer whose navigation lists admin.settings (the pm account). */
const isAdmin = () => (viewer() as { nav?: string[] } | null)?.nav?.includes('admin.settings') ?? false;
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const owner = () => viewer()?.key ?? 'anon';
const dto = (r: Row): RecordTemplate => ({ id: r.id, register_key: r.register_key, name: r.name, record_type: r.record_type, data: r.data, created_at: r.created_at, is_default: r.is_default, default_record_type: r.default_record_type, use_count: r.use_count });
const bad = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });
const plain = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

export const recordTemplateHandlers = [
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
    const r: Row = { id: `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`, register_key: b.register_key, name, record_type: b.record_type ?? null, data: b.data as RecordTemplate['data'], created_at: new Date().toISOString(), owner: owner(), is_active: true, is_default: false, default_record_type: null, use_count: 0 };
    S().push(r);
    return HttpResponse.json(dto(r), { status: 201 });
  }),
  http.post(`${B}/record-templates/:id/archive`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    const wasDefault = r.is_default;
    const scope = r.default_record_type;
    r.is_active = false;
    r.is_default = false;
    r.default_record_type = null;
    // Migration 10501 (C5-3): same type first, then most used, then newest; archived never suggested.
    const alt = wasDefault ? S().filter((x) => x.owner === owner() && x.is_active && x.register_key === r.register_key && x.id !== r.id)
      .sort((a, b) => Number((scope ?? r.record_type) !== null && b.record_type === (scope ?? r.record_type)) - Number((scope ?? r.record_type) !== null && a.record_type === (scope ?? r.record_type)) || b.use_count - a.use_count || b.created_at.localeCompare(a.created_at))[0] : undefined;
    return HttpResponse.json({ ...dto(r), was_default: wasDefault, default_record_type: scope, suggested_alternative: alt ? dto(alt) : null, no_alternative: wasDefault && !alt });
  }),
  http.post(`${B}/record-templates/:id/default`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.recordTemplates.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { record_type?: string | null };
    const scope = 'record_type' in b ? (b.record_type ?? null) : r.record_type;
    if (scope !== null && !/^[a-z][a-z0-9_-]{0,80}$/.test(scope)) return bad('/record_type');
    for (const x of S()) if (x.owner === owner() && x.is_active && x.register_key === r.register_key && x.is_default && x.default_record_type === scope && x.id !== r.id) { x.is_default = false; x.default_record_type = null; }
    r.is_default = true;
    r.default_record_type = scope;
    return HttpResponse.json(dto(r));
  }),
  http.post(`${B}/record-templates/clear-default`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { register_key?: string; record_type?: string | null };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    const scope = 'record_type' in b ? (b.record_type ?? null) : null;
    const cur = S().find((x) => x.owner === owner() && x.is_active && x.register_key === b.register_key && x.is_default && x.default_record_type === scope);
    if (cur) { cur.is_default = false; cur.default_record_type = null; }
    return HttpResponse.json({ register_key: b.register_key, record_type: scope, is_default: false, template_id: cur?.id ?? null });
  }),
  http.get(`${B}/record-templates/resolved-default`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const key = q.get('register_key') ?? '';
    const type = q.get('record_type');
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    if (type !== null && !/^[a-z][a-z0-9_-]{0,80}$/.test(type)) return bad('/record_type');
    const mine = (scope: string | null) => S().find((x) => x.owner === owner() && x.is_active && x.is_default && x.register_key === key && x.default_record_type === scope);
    const chain: Record<string, unknown>[] = [];
    const byType = type ? mine(type) : undefined;
    if (byType) chain.push({ source: 'user_type', template_id: byType.id, name: byType.name, record_type: byType.default_record_type, data: byType.data });
    const byRegister = mine(null);
    if (byRegister) chain.push({ source: 'user_register', template_id: byRegister.id, name: byRegister.name, record_type: byRegister.record_type, data: byRegister.data });
    const proj = P().get(key);
    if (proj && (proj.record_type === null || type === null || proj.record_type === type)) chain.push({ source: 'project', template_id: null, name: null, record_type: proj.record_type, data: proj.data });
    const port = portfolioFor(key, type);
    if (port) chain.push({ source: 'portfolio', template_id: null, name: null, record_type: port.record_type, data: port.data, scope: port.scope, inherited: true });
    return HttpResponse.json({ register_key: key, record_type: type, precedence: ['explicit_template', 'user_type', 'user_register', 'project', 'portfolio'], chain, resolved: chain[0] ?? null });
  }),
  http.post(`${B}/record-templates/applied`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { register_key?: string; record_type?: string | null; source?: string; template_id?: string | null };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!['explicit_template', 'user_type', 'user_register', 'project', 'portfolio'].includes(b.source ?? '')) return bad('/source');
    let useCount: number | null = null;
    if (b.template_id) {
      const r = S().find((x) => x.id === b.template_id && x.owner === owner() && x.is_active && x.register_key === b.register_key);
      if (!r) return problem(404, 'not_found', 'Not found');
      r.use_count += 1;
      useCount = r.use_count;
    }
    return HttpResponse.json({ register_key: b.register_key, record_type: b.record_type ?? null, source: b.source, template_id: b.template_id ?? null, use_count: useCount });
  }),
  http.get(`${B}/record-templates/project-default`, ({ request }) => {
    const g = guard(); if (g) return g;
    const key = new URL(request.url).searchParams.get('register_key') ?? '';
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    return HttpResponse.json(P().get(key) ?? null);
  }),
  http.post(`${B}/record-templates/project-default`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'forbidden', 'Forbidden');
    const b = (await request.json()) as { register_key?: string; record_type?: string | null; data?: Record<string, unknown>; reason?: string };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!b.data || typeof b.data !== 'object' || !Object.values(b.data).every(plain)) return bad('/data');
    if (!b.reason || b.reason.trim().length < 3) return bad('/reason');
    const d: ProjectDefault = { register_key: b.register_key, record_type: b.record_type ?? null, data: b.data, set_by: owner(), updated_at: new Date().toISOString() };
    P().set(b.register_key, d);
    return HttpResponse.json(d);
  }),
  http.post(`${B}/record-templates/project-default/clear`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'forbidden', 'Forbidden');
    const b = (await request.json()) as { register_key?: string; reason?: string };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!b.reason || b.reason.trim().length < 3) return bad('/reason');
    P().delete(b.register_key);
    return HttpResponse.json({ register_key: b.register_key, data: null });
  }),
  http.get(`${B}/record-templates/portfolio-default`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const key = q.get('register_key') ?? '';
    const type = q.get('record_type');
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    if (type !== null && !/^[a-z][a-z0-9_-]{0,80}$/.test(type)) return bad('/record_type');
    return HttpResponse.json(portfolioFor(key, type));
  }),
  http.get(`${B}/record-templates/portfolio-defaults`, ({ request }) => {
    const g = guard(); if (g) return g;
    const key = new URL(request.url).searchParams.get('register_key') ?? '';
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    return HttpResponse.json({ items: [...PF().values()].filter((d) => d.register_key === key) });
  }),
  http.post(`${B}/record-templates/portfolio-default`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'forbidden', 'Forbidden');
    const b = (await request.json()) as { register_key?: string; record_type?: string | null; data?: Record<string, unknown>; reason?: string };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!b.data || typeof b.data !== 'object' || !Object.values(b.data).every(plain)) return bad('/data');
    if (!b.reason || b.reason.trim().length < 3) return bad('/reason');
    const type = b.record_type ?? null;
    const d: PortfolioDefault = { register_key: b.register_key, record_type: type, data: b.data, set_by: owner(), updated_at: new Date().toISOString(), scope: type === null ? 'register' : 'record_type', inherited: true };
    PF().set(portKey(b.register_key, type), d);
    return HttpResponse.json(d);
  }),
  http.post(`${B}/record-templates/portfolio-default/clear`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'forbidden', 'Forbidden');
    const b = (await request.json()) as { register_key?: string; record_type?: string | null; reason?: string };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!b.reason || b.reason.trim().length < 3) return bad('/reason');
    PF().delete(portKey(b.register_key, b.record_type ?? null));
    return HttpResponse.json({ register_key: b.register_key, record_type: b.record_type ?? null, data: null });
  }),
];
