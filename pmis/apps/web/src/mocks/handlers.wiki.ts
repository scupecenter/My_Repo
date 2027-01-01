// MSW handlers of the wiki (contract 0.15.4250 + 0.15.8066, FT-08), in memory like the real API: the Library view reads, the System
// Admin of the mock (key pm) writes, pages link to known sites and only visible links come back, every save keeps the earlier text,
// pages are hidden and never deleted, and the section switches in Settings > Documents > Pages (reason, If-Match, step-up).
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { WikiHistoryRow, WikiPage, WikiPagesSettings } from '@/api/wiki';
import type { DocBlock } from '@/components/RichDocEditor';
import { db, stepUpValid, viewer, type Db } from './db';
import { guard, problem, stepUp } from './handlers';
import { uid } from './ids';
import { SITE_COUNT, siteIndex, siteMeta } from './sites';

const B = API_BASE;
type Ref = { id: string; display_name: string; employee_id: string | null };
type Row = {
  id: string; parent_id: string | null; team: string; title: string; slug: string;
  body: DocBlock[]; body_text: string;
  owner_id: string | null; owner_name: string | null;
  last_verified_at: string | null; verified_by: string | null; reverify_days: number;
  version: number; hidden: boolean; site_ids: string[];
  created_at: string; created_by: string | null; updated_at: string; updated_by: Ref | null;
  history: { version: number; title: string; body: DocBlock[]; body_text: string; changed_by: Ref | null; changed_at: string }[];
};
export const wikiCfg = { enabled: true, max_body: 20000, version: 1, updated_at: null as string | null, updated_by: null as Ref | null };
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const isAdmin = () => viewer()?.key === 'pm';
const me = (): Ref | null => { const v = viewer(); return v ? { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } : null; };
const bad = (path: string, code = 'invalid') => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code, message: code }] });
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const cfgView = (): WikiPagesSettings => ({ ...wikiCfg, can_edit: isAdmin(), can_write: isAdmin() });
const siteRef = (id: string) => { const i = siteIndex(id); if (i < 0 || i >= SITE_COUNT) return null; const m = siteMeta(i); return { id, site_code: m.code, name: m.name } };
const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page';
const textOf = (body: DocBlock[]): string => body.map((b) => ('items' in b ? (b.items as string[]).join('\n') : (b as { text: string }).text)).join('\n').replace(/\n{3,}/g, '\n\n').trim();

const stateOf = (r: Row): WikiPage['verification_state'] => {
  if (!r.last_verified_at) return 'unverified';
  const due = new Date(r.last_verified_at).getTime() + r.reverify_days * 86400000;
  if (due <= Date.now()) return 'overdue';
  if (due <= Date.now() + 14 * 86400000) return 'due_soon';
  return 'verified';
};
const dueOf = (r: Row) => new Date(new Date(r.last_verified_at ?? r.created_at).getTime() + r.reverify_days * 86400000).toISOString();

const view = (r: Row, full: boolean): WikiPage => {
  const base = {
    id: r.id, parent_id: r.parent_id, team: r.team, title: r.title, slug: r.slug, body: r.body, body_text: r.body_text,
    owner: r.owner_id ? { id: r.owner_id, display_name: r.owner_name ?? '' } : null,
    last_verified_at: r.last_verified_at, verified_by: r.verified_by, reverify_days: r.reverify_days,
    verification_state: stateOf(r), due_at: dueOf(r),
    version: r.version, created_by: r.created_by, created_at: r.created_at, updated_at: r.updated_at,
    sites: r.site_ids.flatMap((s) => { const x = siteRef(s); return x ? [x] : []; }),
  };
  const history: WikiHistoryRow[] = [...r.history].reverse().map((h) => ({ version: h.version, title: h.title, changed_by: h.changed_by, changed_at: h.changed_at }));
  return full ? { ...base, history } : base;
};

function check(b: Record<string, unknown>, rows: Row[], selfId: string | null) {
  const team = typeof b.team === 'string' ? b.team.trim() : '';
  if (team.length < 1 || team.length > 60) return { err: bad('/team', 'invalid_length') };
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (title.length < 1 || title.length > 120) return { err: bad('/title', 'invalid_length') };
  const blocks = Array.isArray(b.body) ? (b.body as DocBlock[]) : [];
  const text = textOf(blocks);
  if (text.length > wikiCfg.max_body) return { err: bad('/body', 'too_long') };
  const sites = Array.isArray(b.site_ids) ? [...new Set(b.site_ids as string[])] : [];
  if (sites.length > 200) return { err: bad('/site_ids') };
  if (sites.some((s) => !siteRef(s))) return { err: problem(404, 'not_found', 'The site does not exist.') };
  const parent = typeof b.parent_id === 'string' ? b.parent_id : null;
  if (parent) {
    if (!rows.some((r) => r.id === parent && !r.hidden)) return { err: bad('/parent_id') };
    for (let up: string | null = parent; up; up = rows.find((r) => r.id === up)?.parent_id ?? null) if (up === selfId) return { err: bad('/parent_id', 'cycle') };
  }
  return { team, title, blocks, text, sites, parent };
}

export const wikiHandlers = [
  http.get(`${B}/settings/wiki-pages`, () => { const g = guard(); if (g) return g; const j = cfgView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/wiki-pages`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.wiki.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { enabled?: unknown; max_body?: unknown; reason?: string };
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
  http.get(`${B}/wiki`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const q = (u.searchParams.get('q') ?? '').trim().toLowerCase(), site = u.searchParams.get('site_id');
    const items = S().filter((r) => !r.hidden && (!q || r.title.toLowerCase().includes(q) || r.body_text.toLowerCase().includes(q)) && (!site || r.site_ids.includes(site)))
      .sort((a, b) => a.team.localeCompare(b.team) || a.title.toLowerCase().localeCompare(b.title.toLowerCase())).map((r) => view(r, false));
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/wiki/stale`, () => {
    const g = guard(); if (g) return g;
    const items = S().filter((r) => !r.hidden && new Date(dueOf(r)).getTime() <= Date.now() + 14 * 86400000)
      .sort((a, b) => dueOf(a).localeCompare(dueOf(b))).map((r) => view(r, false));
    return HttpResponse.json({ items });
  }),
  http.post(`${B}/wiki`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Writing a page needs the permission to edit documents.');
    if (!wikiCfg.enabled) return problem(409, 'invalid_transition', 'Pages is off.');
    const c = check((await request.json().catch((err: unknown) => { console.warn('[p1] handlers.wiki.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as Record<string, unknown>, S(), null);
    if ('err' in c) return c.err;
    const now = new Date().toISOString();
    const r: Row = {
      id: `00000000-0000-4000-8000-${String(++seq + 700).padStart(12, '0')}`, parent_id: c.parent, team: c.team, title: c.title,
      slug: slugOf(c.title), body: c.blocks, body_text: c.text,
      owner_id: me()?.id ?? null, owner_name: me()?.display_name ?? null,
      last_verified_at: null, verified_by: null, reverify_days: 90,
      version: 1, hidden: false, site_ids: c.sites,
      created_at: now, created_by: me()?.id ?? null, updated_at: now, updated_by: me(), history: [],
    };
    S().push(r);
    return HttpResponse.json(view(r, true), { status: 201, ...tag(1) });
  }),
  http.get(`${B}/wiki/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === params.id && !x.hidden); if (!r) return problem(404, 'not_found', 'The wiki page does not exist.');
    return HttpResponse.json(view(r, true), tag(r.version));
  }),
  http.put(`${B}/wiki/:id`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Writing a page needs the permission to edit documents.');
    if (!wikiCfg.enabled) return problem(409, 'invalid_transition', 'Pages is off.');
    const r = S().find((x) => x.id === params.id && !x.hidden); if (!r) return problem(404, 'not_found', 'The wiki page does not exist.');
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== r.version) return problem(412, 'precondition_failed', 'The page changed since you read it. Reload and try again.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.wiki.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as Record<string, unknown>;
    const c = check(b, S(), r.id);
    if ('err' in c) return c.err;
    r.history.push({ version: r.version, title: r.title, body: r.body, body_text: r.body_text, changed_by: r.updated_by, changed_at: r.updated_at });
    Object.assign(r, { team: c.team, title: c.title, slug: slugOf(c.title), body: c.blocks, body_text: c.text, parent_id: c.parent, site_ids: c.sites, version: r.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    return HttpResponse.json(view(r, true), tag(r.version));
  }),
  http.post(`${B}/wiki/:id/verify`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Only the owner or an administrator verifies a page.');
    const r = S().find((x) => x.id === params.id && !x.hidden); if (!r) return problem(404, 'not_found', 'The wiki page does not exist.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.wiki.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { reverify_days?: number };
    const days = b.reverify_days ?? 90;
    if (!Number.isInteger(days) || days < 30 || days > 365) return bad('/reverify_days', 'out_of_range');
    Object.assign(r, { last_verified_at: new Date().toISOString(), verified_by: me()?.id ?? null, reverify_days: days, version: r.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(view(r, true), tag(r.version));
  }),
  http.post(`${B}/wiki/:id/hide`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Hiding a page needs the permission to edit documents.');
    const r = S().find((x) => x.id === params.id && !x.hidden); if (!r) return problem(404, 'not_found', 'The wiki page does not exist.');
    r.hidden = true;
    for (const c of S()) if (c.parent_id === r.id) c.parent_id = null;
    return HttpResponse.json({ id: r.id, hidden: true });
  }),
];
