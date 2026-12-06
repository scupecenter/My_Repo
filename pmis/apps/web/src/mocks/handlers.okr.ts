// MSW handlers of I-7 (contract 0.15.5004, migrations 4245 and 4228): the goals (OKR), who reads goals, and the record page. Synthetic data.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Kr = { id: string; title_en: string; title_ar: string | null; metric: string; target: number; current: number; source_register: string | null; source_field: string | null; source_filter: Record<string, unknown>; progress_pct: number };
type Goal = { id: string; title_en: string; title_ar: string | null; period: string; status: string; owner_name: string | null; krs: Kr[]; links: { id: string; kind: string; ref_id: string }[] };
const store = () => {
  const c = db().cfg as { okr?: { goals: Goal[]; org_wide: boolean; vis: number; pages: Record<string, { blocks: unknown[]; version: number }> } };
  return (c.okr ??= { goals: [], org_wide: false, vis: 1, pages: {} });
};
const isAdmin = () => (db().cfg as { _admin?: boolean })._admin !== false;
const pct = (g: Goal) => (g.krs.length ? Math.round(g.krs.reduce((a, k) => a + k.progress_pct, 0) / g.krs.length) : 0);
const health = (g: Goal) => (g.krs.length === 0 ? 'no_results' : pct(g) >= 70 ? 'on_track' : pct(g) >= 40 ? 'at_risk' : 'off_track');
const row = (g: Goal) => ({ id: g.id, title_en: g.title_en, title_ar: g.title_ar, owner_name: g.owner_name, period: g.period, status: g.status, progress_pct: pct(g), health: health(g), key_results: g.krs.length, links: g.links.length });
const detail = (g: Goal) => ({ id: g.id, title_en: g.title_en, title_ar: g.title_ar, owner_name: g.owner_name, period: g.period, status: g.status, can_edit: true,
  health: { id: g.id, progress_pct: pct(g), status: health(g) === 'no_results' ? 'off_track' : health(g) }, key_results: g.krs, links: g.links });
const fields = (...errors: { path: string; code: string }[]) => problem(422, 'validation_failed', 'Validation failed', { errors });
const reasonOk = (b: { reason?: string }) => (b.reason ?? '').trim().length >= 3;
let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const kr = (b: Record<string, unknown>, old?: Kr): Kr => ({ id: old?.id ?? uid(), title_en: String(b.title_en), title_ar: (b.title_ar as string) ?? null, metric: String(b.metric), target: Number(b.target), current: old?.current ?? 0,
  source_register: (b.source_register as string) ?? null, source_field: (b.source_field as string) ?? null, source_filter: (b.source_filter as Record<string, unknown>) ?? {}, progress_pct: old?.progress_pct ?? 0 });

export const okrHandlers = [
  http.get(`${B}/okr/goals`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: store().goals.map(row) }); }),
  http.post(`${B}/okr/goals`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, string>;
    const errs: { path: string; code: string }[] = [];
    if (!b.title_en?.trim()) errs.push({ path: '/title_en', code: 'required' });
    if (!/^\d{4}(-Q[1-4])?$/.test(b.period ?? '')) errs.push({ path: '/period', code: 'invalid' });
    if (!reasonOk(b)) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const goal: Goal = { id: uid(), title_en: b.title_en, title_ar: b.title_ar ?? null, period: b.period, status: b.status ?? 'draft', owner_name: null, krs: [], links: [] };
    store().goals.push(goal);
    return HttpResponse.json(detail(goal), { status: 201 });
  }),
  http.get(`${B}/okr/goals/:id`, ({ params }) => { const g = guard(); if (g) return g; const x = store().goals.find((y) => y.id === params.id); return x ? HttpResponse.json(detail(x)) : problem(404, 'not_found', 'Not found'); }),
  http.put(`${B}/okr/goals/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = store().goals.find((y) => y.id === params.id); if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as Record<string, string>;
    if (!reasonOk(b)) return fields({ path: '/reason', code: 'required' });
    Object.assign(x, { title_en: b.title_en, title_ar: b.title_ar ?? null, period: b.period, status: b.status });
    return HttpResponse.json(detail(x));
  }),
  http.post(`${B}/okr/goals/:id/key-results`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = store().goals.find((y) => y.id === params.id); if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as Record<string, unknown>;
    if (!reasonOk(b as { reason?: string })) return fields({ path: '/reason', code: 'required' });
    x.krs.push(kr(b));
    return HttpResponse.json(detail(x), { status: 201 });
  }),
  http.put(`${B}/okr/goals/:id/key-results/:kid`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = store().goals.find((y) => y.id === params.id); const i = x?.krs.findIndex((k) => k.id === params.kid) ?? -1;
    if (!x || i < 0) return problem(404, 'not_found', 'Not found');
    x.krs[i] = kr((await request.json()) as Record<string, unknown>, x.krs[i]);
    return HttpResponse.json(detail(x));
  }),
  http.post(`${B}/okr/goals/:id/key-results/:kid/refresh`, ({ params }) => {
    const g = guard(); if (g) return g;
    const x = store().goals.find((y) => y.id === params.id); const k = x?.krs.find((y) => y.id === params.kid);
    if (!x || !k) return problem(404, 'not_found', 'Not found');
    k.current = k.target; k.progress_pct = 100;
    return HttpResponse.json(detail(x));
  }),
  http.post(`${B}/okr/goals/:id/links`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = store().goals.find((y) => y.id === params.id); if (!x) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as Record<string, string>;
    if (!reasonOk(b)) return fields({ path: '/reason', code: 'required' });
    x.links.push({ id: uid(), kind: b.kind, ref_id: b.ref_id });
    return HttpResponse.json(detail(x), { status: 201 });
  }),
  http.get(`${B}/settings/goals-visibility`, () => { const g = guard(); if (g) return g; const s = store(); return HttpResponse.json({ org_wide: s.org_wide, version: s.vis, can_edit: isAdmin() }); }),
  http.put(`${B}/settings/goals-visibility`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const s = store();
    const h = request.headers.get('If-Match'); if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== s.vis) return problem(412, 'precondition_failed', 'Changed by someone else; reload');
    const b = (await request.json()) as { org_wide?: boolean; reason?: string };
    if (!reasonOk(b)) return fields({ path: '/reason', code: 'required' });
    s.org_wide = !!b.org_wide; s.vis += 1;
    return HttpResponse.json({ org_wide: s.org_wide, version: s.vis, can_edit: true });
  }),
  http.get(`${B}/registers/:key/records/:entity/page`, ({ params }) => { const g = guard(); if (g) return g; const p = store().pages[String(params.entity)]; return HttpResponse.json({ entity_id: params.entity, blocks: p?.blocks ?? [], version: p?.version ?? 0 }); }),
  http.put(`${B}/registers/:key/records/:entity/page`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { blocks?: unknown[]; reason?: string };
    if (!reasonOk(b)) return fields({ path: '/reason', code: 'required' });
    const s = store(); const id = String(params.entity);
    s.pages[id] = { blocks: b.blocks ?? [], version: (s.pages[id]?.version ?? 0) + 1 };
    return HttpResponse.json({ entity_id: id, ...s.pages[id] });
  }),
];
