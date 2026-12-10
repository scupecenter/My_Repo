// MSW handlers of the whiteboard (FT-37, contract 0.15.8075). Like the real API: only the caller's own boards, titles unique among the
// active ones, at most 60, archived and never deleted; the feature switch needs the settings-admin viewer, a reason and If-Match.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { Whiteboard, WhiteboardElement } from '@/api/whiteboards';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Row = Whiteboard & { owner: string; is_active: boolean };
type State = { rows: Row[]; enabled: boolean; version: number; updated_at: string | null };
const states = new WeakMap<Db, State>();
const S = (): State => { const d = db(); let s = states.get(d); if (!s) { s = { rows: [], enabled: true, version: 1, updated_at: null }; states.set(d, s); } return s; };
let seq = 0;
const owner = () => viewer()?.key ?? 'anon';
const dto = (r: Row): Whiteboard => ({ id: r.id, title: r.title, doc: r.doc, created_at: r.created_at, updated_at: r.updated_at });
const bad = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });
const canEdit = () => viewer()?.key === 'pm';
const COLOR = /^#[0-9a-fA-F]{6}$/;
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= -4000 && v <= 4000;
function validElement(e: WhiteboardElement): boolean {
  if (!e || typeof e !== 'object' || !COLOR.test(e.color ?? '')) return false;
  switch (e.kind) {
    case 'pen': return Array.isArray(e.points) && e.points.length >= 2 && e.points.length <= 5000 && e.points.every((p) => num(p.x) && num(p.y));
    case 'line': case 'arrow': case 'rect': case 'ellipse': return num(e.x1) && num(e.y1) && num(e.x2) && num(e.y2);
    case 'text': return num(e.x) && num(e.y) && typeof e.text === 'string' && e.text.trim().length >= 1 && e.text.length <= 300;
    default: return false;
  }
}

export const whiteboardHandlers = [
  http.get(`${B}/whiteboards/settings`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    return HttpResponse.json({ enabled: s.enabled, version: s.version, updated_at: s.updated_at, can_edit: canEdit() }, { headers: { ETag: `"${s.version}"` } });
  }),
  http.put(`${B}/whiteboards/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canEdit()) return problem(403, 'action_forbidden', 'Forbidden');
    const s = S();
    const m = request.headers.get('If-Match');
    if (!m) return problem(428, 'precondition_required', 'If-Match is required');
    if (m !== `"${s.version}"`) return problem(412, 'precondition_failed', 'The values changed');
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    if (typeof b.enabled !== 'boolean' || !b.reason || b.reason.trim().length < 3) return bad('/enabled');
    if (b.enabled === s.enabled) return problem(409, 'invalid_transition', 'Already in this state');
    s.enabled = b.enabled;
    s.version += 1;
    s.updated_at = new Date().toISOString();
    return HttpResponse.json({ enabled: s.enabled, version: s.version, updated_at: s.updated_at, can_edit: true }, { headers: { ETag: `"${s.version}"` } });
  }),
  http.get(`${B}/whiteboards`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    return HttpResponse.json({ items: s.rows.filter((r) => r.owner === owner() && r.is_active).map(dto), enabled: s.enabled });
  }),
  http.get(`${B}/whiteboards/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().rows.find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json(dto(r));
  }),
  http.post(`${B}/whiteboards`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const s = S();
    const b = (await request.json()) as { id?: string | null; title?: string; doc?: { elements?: WhiteboardElement[] } };
    const title = (b.title ?? '').trim();
    if (!title || title.length > 80) return bad('/title');
    if (!b.doc || !Array.isArray(b.doc.elements) || b.doc.elements.length > 2000 || !b.doc.elements.every(validElement)) return bad('/doc');
    if (!s.enabled) return problem(409, 'feature_disabled', 'The whiteboard is off');
    const mine = s.rows.filter((r) => r.owner === owner() && r.is_active);
    const now = new Date().toISOString();
    if (b.id) {
      const r = mine.find((x) => x.id === b.id);
      if (!r) return problem(404, 'not_found', 'Not found');
      if (mine.some((x) => x.id !== r.id && x.title.toLowerCase() === title.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
      r.title = title;
      r.doc = { elements: b.doc.elements };
      r.updated_at = now;
      return HttpResponse.json(dto(r), { status: 201 });
    }
    if (mine.length >= 60) return bad('/title');
    if (mine.some((x) => x.title.toLowerCase() === title.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
    const r: Row = { id: `00000000-0000-4000-b000-${String(++seq).padStart(12, '0')}`, title, doc: { elements: b.doc.elements }, created_at: now, updated_at: now, owner: owner(), is_active: true };
    s.rows.push(r);
    return HttpResponse.json(dto(r), { status: 201 });
  }),
  http.post(`${B}/whiteboards/:id/archive`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = S().rows.find((x) => x.id === String(params.id) && x.owner === owner() && x.is_active);
    if (!r) return problem(404, 'not_found', 'Not found');
    r.is_active = false;
    r.updated_at = new Date().toISOString();
    return HttpResponse.json(dto(r));
  }),
];
