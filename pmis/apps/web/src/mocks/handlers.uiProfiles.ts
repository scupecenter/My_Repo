// MSW handlers of the favourite UI profile (contract 0.15.881). Like the real API: only the caller's own profiles, names unique per person among the active ones, at most 20,
// one favourite, hidden and never deleted. The admin default is a guarded setting (System Admin, reason, step-up, If-Match). The state is per mock database and per viewer.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { UiProfile } from '@/api/uiProfiles';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Row = UiProfile & { owner: string; is_active: boolean };
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const owner = () => viewer()?.key ?? 'anon';
const dto = (r: Row): UiProfile => ({ id: r.id, name: r.name, values: r.values, favourite: r.favourite, updated_at: r.updated_at });
const bad = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });
const BOOLS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'remember_scroll', 'celebrate', 'swipe', 'nav_icons', 'nav_auto'];
export const validValues = (v: unknown, personal: boolean): boolean => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const bools = personal ? [...BOOLS, 'totals_row', 'chart_png'] : BOOLS.slice(6);
  return Object.entries(v as Record<string, unknown>).every(([k, x]) => (bools.includes(k) ? typeof x === 'boolean' : k === 'motion' ? x === 'auto' || x === 'reduced' : k === 'site_layout' ? x === 'list' || x === 'row' || x === 'timeline' : false));
};
const now = () => new Date().toISOString();

export const uiProfileHandlers = [
  http.get(`${B}/ui-profiles`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: S().filter((r) => r.owner === owner() && r.is_active).sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.name.localeCompare(b.name)).map(dto) });
  }),
  http.post(`${B}/ui-profiles`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { name?: string; values?: unknown; favourite?: boolean };
    const name = (b.name ?? '').trim();
    if (!name || name.length > 60) return bad('/name');
    if (!validValues(b.values, true)) return bad('/values');
    const mine = S().filter((r) => r.owner === owner() && r.is_active);
    if (mine.length >= 20) return bad('/name');
    if (mine.some((r) => r.name.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
    if (b.favourite) mine.forEach((r) => { r.favourite = false; });
    const r: Row = { id: `00000000-0000-4000-b000-${String(++seq).padStart(12, '0')}`, name, values: b.values as UiProfile['values'], favourite: !!b.favourite, updated_at: now(), owner: owner(), is_active: true };
    S().push(r);
    return HttpResponse.json(dto(r), { status: 201 });
  }),
  http.patch(`${B}/ui-profiles/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { name?: string; values?: unknown; favourite?: boolean };
    const name = b.name === undefined ? r.name : b.name.trim();
    if (!name || name.length > 60) return bad('/name');
    if (b.values !== undefined && !validValues(b.values, true)) return bad('/values');
    if (S().some((x) => x !== r && x.owner === owner() && x.is_active && x.name.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
    if (b.favourite) S().filter((x) => x.owner === owner() && x.is_active).forEach((x) => { x.favourite = false; });
    Object.assign(r, { name, values: b.values === undefined ? r.values : (b.values as UiProfile['values']), favourite: b.favourite ?? r.favourite, updated_at: now() });
    return HttpResponse.json(dto(r));
  }),
  http.post(`${B}/ui-profiles/:id/archive`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    r.is_active = false; r.favourite = false;
    return HttpResponse.json(dto(r));
  }),
];
