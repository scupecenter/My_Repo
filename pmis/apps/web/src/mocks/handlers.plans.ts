// MSW handlers for /sites/:id/plans, /plans/*, /pins/:id, /markups/:id (PM-1, contract 0.15.9596). Gated on the ui.features plan_markup switch like the database.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { guard, problem } from './handlers';
import { UI_FEATURES_SEED, type UiFeaturesSetting } from '@/api/uiFeatures';
import { snagsOfSite } from './handlers.qc';
import { db } from './db';

const B = API_BASE;
type Pin = { id: string; sheet_id: string; snag_id: string; snag_title: string; snag_status: string; snag_severity: string; page_no: number; x: number; y: number; note: string | null; created_at: string };
type Markup = { id: string; sheet_id: string; page_no: number; kind: string; points: { x: number; y: number }[]; color: string; created_at: string };
type Sheet = { id: string; site_id: string; title: string; page_count: number; mime_type: string; ext: string; size_bytes: number; created_at: string };
type PlansState = { sheets: Sheet[]; pins: Pin[]; markups: Markup[]; seededSites: string[] };
const S = (): PlansState => {
  const d = db() as unknown as { plans?: PlansState };
  d.plans ??= { sheets: [], pins: [], markups: [], seededSites: [] };
  return d.plans;
};
const uf = () => (db().cfg as unknown as { uiFeatures?: UiFeaturesSetting }).uiFeatures ?? { sections: structuredClone(UI_FEATURES_SEED), version: 0 } as UiFeaturesSetting;
const on = () => (uf().sections as unknown as { plan_markup?: { enabled: boolean } }).plan_markup?.enabled === true;
const off = () => problem(422, 'feature_disabled', 'Plan markup is off. A System Admin turns it on in Settings.');
const now = () => new Date().toISOString();

function seed(siteId: string) {
  const s = S();
  if (s.seededSites.includes(siteId)) return;
  s.seededSites.push(siteId);
  const sheet: Sheet = { id: crypto.randomUUID(), site_id: siteId, title: 'Ground floor plan', page_count: 2, mime_type: 'image/png', ext: 'png', size_bytes: 482113, created_at: now() };
  s.sheets.push(sheet);
  const first = snagsOfSite(siteId)[0];
  if (first?.id && first.title && first.status) s.pins.push({ id: crypto.randomUUID(), sheet_id: sheet.id, snag_id: first.id, snag_title: first.title, snag_status: first.status, snag_severity: first.severity ?? '', page_no: 1, x: 0.32, y: 0.44, note: null, created_at: now() });
  s.markups.push({ id: crypto.randomUUID(), sheet_id: sheet.id, page_no: 1, kind: 'rect', points: [{ x: 0.6, y: 0.2 }, { x: 0.75, y: 0.35 }], color: '#e11d48', created_at: now() });
}

export const plansHandlers = [
  http.get(`${B}/sites/:id/plans`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    seed(String(params.id));
    const items = S().sheets.filter((x) => x.site_id === String(params.id)).map((sh) => ({
      ...sh,
      uploaded_by: null,
      pin_count: S().pins.filter((p) => p.sheet_id === sh.id).length,
      markup_count: S().markups.filter((m) => m.sheet_id === sh.id).length,
    }));
    return HttpResponse.json({ items });
  }),
  http.post(`${B}/sites/:id/plans`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const form = await request.formData().catch((err: unknown) => { console.warn('[p1] handlers.plans.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    const title = String(form?.get('title') ?? '').trim();
    if (!title) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/title', code: 'required' }] });
    const pages = Math.max(1, Math.min(200, Math.floor(Number(form?.get('page_count') ?? 1)) || 1));
    const sh: Sheet = { id: crypto.randomUUID(), site_id: String(params.id), title, page_count: pages, mime_type: 'application/pdf', ext: 'pdf', size_bytes: 1024, created_at: now() };
    S().sheets.unshift(sh);
    return HttpResponse.json({ id: sh.id });
  }),
  http.get(`${B}/plans/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const sh = S().sheets.find((x) => x.id === String(params.id));
    if (!sh) return problem(404, 'not_found', 'No such plan sheet.');
    return HttpResponse.json({
      sheet: { ...sh, uploaded_by: null },
      pins: S().pins.filter((p) => p.sheet_id === sh.id),
      markups: S().markups.filter((m) => m.sheet_id === sh.id),
    });
  }),
  http.delete(`${B}/plans/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const sh = S().sheets.find((x) => x.id === String(params.id));
    if (!sh) return problem(404, 'not_found', 'No such plan sheet.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.plans.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { reason?: string };
    if (String(b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    S().sheets = S().sheets.filter((x) => x.id !== sh.id);
    return HttpResponse.json({ id: sh.id, archived: true });
  }),
  http.post(`${B}/plans/:id/pins`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const sh = S().sheets.find((x) => x.id === String(params.id));
    if (!sh) return problem(404, 'not_found', 'No such plan sheet.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.plans.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { snag_id?: string; x?: number; y?: number; page_no?: number; note?: string };
    const sn = snagsOfSite(sh.site_id).find((x) => x.id === b.snag_id);
    if (!sn?.id || !sn.title || !sn.status) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/snag_id', code: 'invalid' }] });
    if (typeof b.x !== 'number' || typeof b.y !== 'number' || b.x < 0 || b.x > 1 || b.y < 0 || b.y > 1) {
      return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/x', code: 'invalid' }] });
    }
    const pin: Pin = { id: crypto.randomUUID(), sheet_id: sh.id, snag_id: sn.id, snag_title: sn.title, snag_status: sn.status ?? '', snag_severity: sn.severity ?? '', page_no: b.page_no ?? 1, x: b.x, y: b.y, note: b.note ?? null, created_at: now() };
    S().pins.push(pin);
    return HttpResponse.json({ id: pin.id });
  }),
  http.patch(`${B}/pins/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const pin = S().pins.find((x) => x.id === String(params.id));
    if (!pin) return problem(404, 'not_found', 'No such pin.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.plans.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { x?: number; y?: number; page_no?: number };
    if (typeof b.x === 'number') pin.x = b.x;
    if (typeof b.y === 'number') pin.y = b.y;
    if (typeof b.page_no === 'number') pin.page_no = b.page_no;
    return HttpResponse.json({ id: pin.id });
  }),
  http.delete(`${B}/pins/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const pin = S().pins.find((x) => x.id === String(params.id));
    if (!pin) return problem(404, 'not_found', 'No such pin.');
    S().pins = S().pins.filter((x) => x.id !== pin.id);
    return HttpResponse.json({ id: pin.id, archived: true });
  }),
  http.post(`${B}/plans/:id/markups`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const sh = S().sheets.find((x) => x.id === String(params.id));
    if (!sh) return problem(404, 'not_found', 'No such plan sheet.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.plans.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { kind?: string; points?: { x: number; y: number }[]; color?: string; page_no?: number };
    if (!b.kind || !Array.isArray(b.points) || b.points.length < 2) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/points', code: 'invalid' }] });
    const m: Markup = { id: crypto.randomUUID(), sheet_id: sh.id, page_no: b.page_no ?? 1, kind: b.kind, points: b.points, color: b.color ?? '#e11d48', created_at: now() };
    S().markups.push(m);
    return HttpResponse.json({ id: m.id });
  }),
  http.delete(`${B}/markups/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!on()) return off();
    const m = S().markups.find((x) => x.id === String(params.id));
    if (!m) return problem(404, 'not_found', 'No such markup.');
    S().markups = S().markups.filter((x) => x.id !== m.id);
    return HttpResponse.json({ id: m.id, archived: true });
  }),
];
