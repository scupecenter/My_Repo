// MSW handlers of Pages (contract 0.15.8042, N-096), in memory like the real API: everyone signed in reads, the System Admin of the mock (key pm) writes, links only to known
// sites, one version number per page, the earlier text kept, hidden and never deleted. The switch is on by default.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { WikiPage } from '@/api/types';
import { db, stepUpValid, viewer, type Db } from './db';
import { guard, problem, stepUp } from './handlers';
import { uid } from './ids';
import { SITE_COUNT, siteIndex, siteMeta } from './sites';

const B = API_BASE;
type Ref = { id: string; display_name: string; employee_id: string | null };
type Row = { id: string; parent_id: string | null; title: string; body: string; version: number; hidden: boolean; site_ids: string[]; created_at: string; created_by: Ref | null; updated_at: string; updated_by: Ref | null; history: { version: number; title: string; changed_by: Ref | null; changed_at: string }[] };
export const wikiCfg = { enabled: true, max_body: 20000, version: 1, updated_at: null as string | null, updated_by: null as Ref | null };
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const isAdmin = () => viewer()?.key === 'pm';
const me = (): Ref | null => { const v = viewer(); return v ? { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } : null; };
const bad = (path: string, code = 'invalid') => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code, message: code }] });
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const cfgView = () => ({ ...wikiCfg, can_edit: isAdmin(), can_write: isAdmin() });
const siteRef = (id: string) => { const i = siteIndex(id); if (i < 0 || i >= SITE_COUNT) return null; const m = siteMeta(i); return { id, site_code: m.code, name: m.name }; };
const view = (r: Row, full: boolean): WikiPage => {
  const base = { id: r.id, parent_id: r.parent_id, title: r.title, version: r.version, updated_at: r.updated_at, updated_by: r.updated_by, sites: r.site_ids.flatMap((s) => { const x = siteRef(s); return x ? [x] : []; }) };
  return full ? { ...base, body: r.body, created_at: r.created_at, created_by: r.created_by, history: [...r.history].reverse() } : base;
};

function check(b: Record<string, unknown>, rows: Row[], selfId: string | null) {
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (title.length < 1 || title.length > 120) return { err: bad('/title') };
  const text = typeof b.body === 'string' ? b.body : '';
  if (text.length > wikiCfg.max_body) return { err: bad('/body', 'too_long') };
  const sites = Array.isArray(b.site_ids) ? [...new Set(b.site_ids as string[])] : [];
  if (sites.length > 200) return { err: bad('/site_ids') };
  if (sites.some((s) => !siteRef(s))) return { err: problem(404, 'not_found', 'The site does not exist.') };
  const parent = typeof b.parent_id === 'string' ? b.parent_id : null;
  if (parent) {
    if (!rows.some((r) => r.id === parent && !r.hidden)) return { err: bad('/parent_id') };
    for (let up: string | null = parent; up; up = rows.find((r) => r.id === up)?.parent_id ?? null) if (up === selfId) return { err: bad('/parent_id', 'cycle') };
  }
  return { title, text, sites, parent };
}

export const wikiHandlers = [
  http.get(`${B}/settings/wiki-pages`, () => { const g = guard(); if (g) return g; const j = cfgView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/wiki-pages`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json().catch(() => ({}))) as { enabled?: unknown; max_body?: unknown; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (!Number.isInteger(b.max_body) || (b.max_body as number) < 1000 || (b.max_body as number) > 100000) errs.push({ path: '/max_body', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== wikiCfg.version) return problem(412, 'precondition_failed', 'Changed by someone else; reload');
    if (!stepUpValid()) return stepUp();
    if (wikiCfg.enabled === b.enabled && wikiCfg.max_body === b.max_body) return problem(409, 'invalid_transition', 'These are already the Pages settings in force.');
    Object.assign(wikiCfg, { enabled: b.enabled as boolean, max_body: b.max_body as number, version: wikiCfg.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    const j = cfgView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/wiki-pages`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const q = (u.searchParams.get('q') ?? '').trim().toLowerCase(), site = u.searchParams.get('site_id');
    const items = S().filter((r) => !r.hidden && (!q || r.title.toLowerCase().includes(q) || r.body.toLowerCase().includes(q)) && (!site || r.site_ids.includes(site)))
      .sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase())).map((r) => view(r, false));
    return HttpResponse.json({ items });
  }),
  http.post(`${B}/wiki-pages`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Writing a page needs the permission to edit documents.');
    if (!wikiCfg.enabled) return problem(409, 'invalid_transition', 'Pages is off.');
    const c = check((await request.json().catch(() => ({}))) as Record<string, unknown>, S(), null);
    if ('err' in c) return c.err;
    const now = new Date().toISOString();
    const r: Row = { id: `00000000-0000-4000-8000-${String(++seq + 700).padStart(12, '0')}`, parent_id: c.parent, title: c.title, body: c.text, version: 1, hidden: false, site_ids: c.sites, created_at: now, created_by: me(), updated_at: now, updated_by: me(), history: [] };
    S().push(r);
    return HttpResponse.json(view(r, true), { status: 201 });
  }),
  http.get(`${B}/wiki-pages/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === params.id && !x.hidden); if (!r) return problem(404, 'not_found', 'The page does not exist.');
    return HttpResponse.json(view(r, true));
  }),
  http.put(`${B}/wiki-pages/:id`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Writing a page needs the permission to edit documents.');
    if (!wikiCfg.enabled) return problem(409, 'invalid_transition', 'Pages is off.');
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const r = S().find((x) => x.id === params.id && !x.hidden); if (!r) return problem(404, 'not_found', 'The page does not exist.');
    const c = check(b, S(), r.id);
    if ('err' in c) return c.err;
    if (b.version !== r.version) return problem(412, 'precondition_failed', 'The page was changed by someone else. Reload it.');
    if (r.title === c.title && r.body === c.text && r.parent_id === c.parent && [...r.site_ids].sort().join() === [...c.sites].sort().join()) return problem(409, 'invalid_transition', 'Nothing was changed.');
    r.history.push({ version: r.version, title: r.title, changed_by: r.updated_by, changed_at: r.updated_at });
    Object.assign(r, { title: c.title, body: c.text, parent_id: c.parent, site_ids: c.sites, version: r.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    return HttpResponse.json(view(r, true));
  }),
  http.post(`${B}/wiki-pages/:id/hide`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Hiding a page needs the permission to edit documents.');
    const r = S().find((x) => x.id === params.id && !x.hidden); if (!r) return problem(404, 'not_found', 'The page does not exist.');
    r.hidden = true;
    for (const c of S()) if (c.parent_id === r.id) c.parent_id = null;
    return HttpResponse.json({ id: r.id, hidden: true });
  }),
];
