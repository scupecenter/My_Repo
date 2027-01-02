// MSW handlers of whiteboards (contract 0.15.8043, N-096), in memory like the real API: everyone signed in reads, the System Admin of the mock (key pm) changes, a note has a place on
// the canvas (0 to 5000), a colour from the list and an optional parent (same board, no loop), one version number per note, hidden and never deleted. The switch is on by default.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { Whiteboard, WhiteboardNote } from '@/api/types';
import { db, stepUpValid, viewer, type Db } from './db';
import { guard, problem, stepUp } from './handlers';
import { uid } from './ids';

const B = API_BASE;
type Ref = { id: string; display_name: string; employee_id: string | null };
type NoteRow = WhiteboardNote & { hidden: boolean };
type BoardRow = { id: string; title: string; version: number; hidden: boolean; updated_at: string; updated_by: Ref | null; notes: NoteRow[] };
const COLORS = ['yellow', 'green', 'blue', 'pink', 'grey'];
export const wbCfg = { enabled: true, max_notes: 200, version: 1, updated_at: null as string | null, updated_by: null as Ref | null };
const states = new WeakMap<Db, BoardRow[]>();
const S = (): BoardRow[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const isAdmin = () => viewer()?.key === 'pm';
const me = (): Ref | null => { const v = viewer(); return v ? { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } : null; };
const bad = (path: string, code = 'invalid') => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code, message: code }] });
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const cfgView = () => ({ ...wbCfg, can_edit: isAdmin(), can_write: isAdmin() });
const noteView = (n: NoteRow): WhiteboardNote => { const x: Partial<NoteRow> = { ...n }; delete x.hidden; return x as WhiteboardNote; };
const boardView = (b: BoardRow, full: boolean): Whiteboard => {
  const live = b.notes.filter((n) => !n.hidden);
  const base = { id: b.id, title: b.title, version: b.version, updated_at: b.updated_at, updated_by: b.updated_by, note_count: live.length };
  return full ? { ...base, notes: live.map(noteView) } : base;
};
const gate = () => guard() ?? (!isAdmin() ? problem(403, 'action_forbidden', 'Changing a whiteboard needs the permission to edit documents.') : !wbCfg.enabled ? problem(409, 'invalid_transition', 'The whiteboard is off.') : null);
const find = (id: string) => S().find((b) => b.id === id && !b.hidden);
const findNote = (id: string) => { for (const b of S()) { const n = b.notes.find((x) => x.id === id && !x.hidden); if (n && !b.hidden) return { b, n }; } return null; };

function checkNote(b: Record<string, unknown>, board: BoardRow, selfId: string | null) {
  const text = typeof b.body === 'string' ? b.body.trim() : '';
  if (text.length < 1 || text.length > 300) return { err: bad('/body') };
  const color = b.color === undefined && selfId === null ? 'yellow' : b.color;
  if (typeof color !== 'string' || !COLORS.includes(color)) return { err: bad('/color') };
  const inside = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 5000;
  if (!inside(b.x)) return { err: bad('/x', 'out_of_range') };
  if (!inside(b.y)) return { err: bad('/y', 'out_of_range') };
  const parent = typeof b.parent_id === 'string' ? b.parent_id : null;
  if (parent) {
    if (!board.notes.some((n) => n.id === parent && !n.hidden)) return { err: bad('/parent_id') };
    for (let up: string | null = parent; up; up = board.notes.find((n) => n.id === up)?.parent_id ?? null) if (up === selfId) return { err: bad('/parent_id', 'cycle') };
  }
  return { text, color: color as WhiteboardNote['color'], x: b.x as number, y: b.y as number, parent };
}

export const whiteboardHandlers = [
  http.get(`${B}/settings/whiteboard`, () => { const g = guard(); if (g) return g; const j = cfgView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/whiteboard`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.whiteboard.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { enabled?: unknown; max_notes?: unknown; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (!Number.isInteger(b.max_notes) || (b.max_notes as number) < 10 || (b.max_notes as number) > 1000) errs.push({ path: '/max_notes', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== wbCfg.version) return problem(412, 'precondition_failed', 'Changed by someone else; reload');
    if (!stepUpValid()) return stepUp();
    if (wbCfg.enabled === b.enabled && wbCfg.max_notes === b.max_notes) return problem(409, 'invalid_transition', 'These are already the whiteboard settings in force.');
    Object.assign(wbCfg, { enabled: b.enabled as boolean, max_notes: b.max_notes as number, version: wbCfg.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    const j = cfgView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/whiteboards`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: S().filter((b) => !b.hidden).sort((a, c) => c.updated_at.localeCompare(a.updated_at)).map((b) => boardView(b, false)) }); }),
  http.post(`${B}/whiteboards`, async ({ request }) => {
    const g = gate(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.whiteboard.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { title?: unknown };
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (title.length < 1 || title.length > 120) return bad('/title');
    const r: BoardRow = { id: `00000000-0000-4000-8000-${String(++seq + 800).padStart(12, '0')}`, title, version: 1, hidden: false, updated_at: new Date().toISOString(), updated_by: me(), notes: [] };
    S().push(r);
    return HttpResponse.json(boardView(r, true), { status: 201 });
  }),
  http.get(`${B}/whiteboards/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = find(params.id as string); if (!r) return problem(404, 'not_found', 'The board does not exist.');
    return HttpResponse.json(boardView(r, true));
  }),
  http.put(`${B}/whiteboards/:id`, async ({ request, params }) => {
    const g = gate(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.whiteboard.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { title?: unknown; version?: unknown };
    const r = find(params.id as string); if (!r) return problem(404, 'not_found', 'The board does not exist.');
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (title.length < 1 || title.length > 120) return bad('/title');
    if (b.version !== r.version) return problem(412, 'precondition_failed', 'The board was changed by someone else. Reload it.');
    if (r.title === title) return problem(409, 'invalid_transition', 'Nothing was changed.');
    Object.assign(r, { title, version: r.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    return HttpResponse.json(boardView(r, true));
  }),
  http.post(`${B}/whiteboards/:id/hide`, ({ params }) => {
    const g = gate(); if (g) return g;
    const r = find(params.id as string); if (!r) return problem(404, 'not_found', 'The board does not exist.');
    r.hidden = true;
    return HttpResponse.json({ id: r.id, hidden: true });
  }),
  http.post(`${B}/whiteboards/:id/notes`, async ({ request, params }) => {
    const g = gate(); if (g) return g;
    const r = find(params.id as string); if (!r) return problem(404, 'not_found', 'The board does not exist.');
    const c = checkNote((await request.json().catch((err: unknown) => { console.warn('[p1] handlers.whiteboard.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as Record<string, unknown>, r, null);
    if ('err' in c) return c.err;
    if (r.notes.filter((n) => !n.hidden).length >= wbCfg.max_notes) return bad('/body', 'board_full');
    const n: NoteRow = { id: `00000000-0000-4000-8000-${String(++seq + 900).padStart(12, '0')}`, board_id: r.id, parent_id: c.parent, body: c.text, color: c.color, x: c.x, y: c.y, version: 1, updated_at: new Date().toISOString(), updated_by: me(), hidden: false };
    r.notes.push(n); r.updated_at = n.updated_at;
    return HttpResponse.json(noteView(n), { status: 201 });
  }),
  http.patch(`${B}/whiteboard-notes/:id`, async ({ request, params }) => {
    const g = gate(); if (g) return g;
    const f = findNote(params.id as string); if (!f) return problem(404, 'not_found', 'The note does not exist.');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.whiteboard.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as Record<string, unknown>;
    const c = checkNote(b, f.b, f.n.id);
    if ('err' in c) return c.err;
    if (b.version !== f.n.version) return problem(412, 'precondition_failed', 'The note was changed by someone else. Reload the board.');
    if (f.n.body === c.text && f.n.color === c.color && f.n.x === c.x && f.n.y === c.y && f.n.parent_id === c.parent) return problem(409, 'invalid_transition', 'Nothing was changed.');
    Object.assign(f.n, { body: c.text, color: c.color, x: c.x, y: c.y, parent_id: c.parent, version: f.n.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    f.b.updated_at = f.n.updated_at;
    return HttpResponse.json(noteView(f.n));
  }),
  http.post(`${B}/whiteboard-notes/:id/hide`, ({ params }) => {
    const g = gate(); if (g) return g;
    const f = findNote(params.id as string); if (!f) return problem(404, 'not_found', 'The note does not exist.');
    f.n.hidden = true;
    for (const x of f.b.notes) if (x.parent_id === f.n.id) x.parent_id = null;
    return HttpResponse.json({ id: f.n.id, hidden: true });
  }),
];
