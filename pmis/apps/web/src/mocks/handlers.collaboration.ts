// MSW handlers of the collaboration lane (migration 8060): feature switches, mind maps (If-Match versions) and video comments.
// The state is per mock database (module memory), like the API's tables.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { viewer } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
const KEYS = ['canvas', 'template_gallery', 'chat_channels', 'video_comments', 'calls', 'autonomous_agents'] as const;
type Key = (typeof KEYS)[number];
const sw: Record<Key, boolean> = { canvas: true, template_gallery: true, chat_channels: true, video_comments: true, calls: false, autonomous_agents: false };
type Cv = { id: string; kind: string; title: string; document: object; visibility: string; owner_id: string; version: number; updated_at: string };
type Vc = { id: string; media_ref: string; timestamp_ms: number; pin_x: number | null; pin_y: number | null; body: string; author_id: string; parent_id: string | null; resolved: boolean; created_at: string };
let canvases: Cv[] = [];
const comments: Vc[] = [];
let seq = 0;
const uid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const invalid = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });
const off = (k: Key) => (sw[k] ? null : problem(409, 'conflict', 'Conflict', { detail: `This feature is switched off by an administrator: ${k}` }));
const reasonOk = (r: unknown) => typeof r === 'string' && r.trim().length >= 3;
const admin = () => viewer()?.key === 'pm';

export const collaborationHandlers = [
  http.get(`${B}/collaboration/settings`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: KEYS.map((key) => ({ key, enabled: sw[key], config: {}, updated_at: '2026-12-06T00:00:00Z' })) });
  }),
  http.put(`${B}/collaboration/settings/:key`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'action_forbidden', 'Forbidden');
    const key = params.key as Key;
    const b = await request.json() as { enabled?: boolean; reason?: string };
    if (!KEYS.includes(key)) return problem(404, 'not_found', 'Not found');
    if (typeof b.enabled !== 'boolean') return invalid('/enabled');
    if (!reasonOk(b.reason)) return invalid('/reason');
    sw[key] = b.enabled;
    return HttpResponse.json({ key, enabled: sw[key], config: {}, updated_at: new Date().toISOString() });
  }),
  http.get(`${B}/collaboration/canvas`, () => {
    const g = guard(); if (g) return g;
    const o = off('canvas'); if (o) return o;
    return HttpResponse.json({ items: [...canvases].reverse() });
  }),
  http.post(`${B}/collaboration/canvas`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const o = off('canvas'); if (o) return o;
    const b = await request.json() as Partial<Cv> & { reason?: string };
    if (b.kind !== 'mind_map' && b.kind !== 'whiteboard') return invalid('/kind');
    if (!b.title?.trim()) return invalid('/title');
    if (!reasonOk(b.reason)) return invalid('/reason');
    const row: Cv = { id: uid(), kind: b.kind, title: b.title.trim(), document: b.document ?? { nodes: [], edges: [] }, visibility: b.visibility ?? 'private', owner_id: String(viewer()?.key ?? 'u'), version: 1, updated_at: new Date().toISOString() };
    canvases.push(row);
    return HttpResponse.json(row);
  }),
  http.put(`${B}/collaboration/canvas/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const o = off('canvas'); if (o) return o;
    const row = canvases.find((c) => c.id === params.id);
    if (!row) return problem(404, 'not_found', 'Not found');
    const im = request.headers.get('If-Match');
    if (!im) return problem(428, 'precondition_required', 'Precondition required');
    if (im.replace(/"/g, '') !== String(row.version)) return problem(412, 'version_conflict', 'Precondition failed');
    const b = await request.json() as Partial<Cv> & { reason?: string };
    if (!b.title?.trim()) return invalid('/title');
    if (!reasonOk(b.reason)) return invalid('/reason');
    Object.assign(row, { title: b.title.trim(), document: b.document ?? row.document, visibility: b.visibility ?? row.visibility, version: row.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(row);
  }),
  http.delete(`${B}/collaboration/canvas/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json().catch((err) => { console.warn('handlers.collaboration.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; }) as { reason?: string };
    if (!reasonOk(b.reason)) return invalid('/reason');
    if (!canvases.some((c) => c.id === params.id)) return problem(404, 'not_found', 'Not found');
    canvases = canvases.filter((c) => c.id !== params.id);
    return HttpResponse.json({});
  }),
  http.get(`${B}/collaboration/video-comments`, ({ request }) => {
    const g = guard(); if (g) return g;
    const o = off('video_comments'); if (o) return o;
    const ref = new URL(request.url).searchParams.get('media_ref');
    if (!ref) return invalid('/media_ref');
    return HttpResponse.json({ items: comments.filter((c) => c.media_ref === ref).sort((a, b) => a.timestamp_ms - b.timestamp_ms) });
  }),
  http.post(`${B}/collaboration/video-comments`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const o = off('video_comments'); if (o) return o;
    const b = await request.json() as Partial<Vc>;
    if (!b.media_ref?.trim()) return invalid('/media_ref');
    if (typeof b.timestamp_ms !== 'number' || b.timestamp_ms < 0) return invalid('/timestamp_ms');
    if (!b.body?.trim()) return invalid('/body');
    for (const k of ['pin_x', 'pin_y'] as const) if (b[k] != null && (b[k]! < 0 || b[k]! > 1)) return invalid(`/${k}`);
    const row: Vc = { id: uid(), media_ref: b.media_ref, timestamp_ms: Math.round(b.timestamp_ms), pin_x: b.pin_x ?? null, pin_y: b.pin_y ?? null, body: b.body.trim(), author_id: String(viewer()?.key ?? 'u'), parent_id: b.parent_id ?? null, resolved: false, created_at: new Date().toISOString() };
    comments.push(row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/collaboration/video-comments/:id/resolve`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const row = comments.find((c) => c.id === params.id);
    if (!row) return problem(404, 'not_found', 'Not found');
    const b = await request.json() as { resolved?: boolean; reason?: string };
    if (typeof b.resolved !== 'boolean') return invalid('/resolved');
    if (!reasonOk(b.reason)) return invalid('/reason');
    row.resolved = b.resolved;
    return HttpResponse.json(row);
  }),
];
