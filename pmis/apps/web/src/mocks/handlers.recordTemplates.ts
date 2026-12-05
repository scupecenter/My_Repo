// MSW handlers of the personal record templates (contract 0.15.621). Like the real API: only the caller's own, names unique per register among the active ones,
// at most 30 per register, plain values only, hidden and never deleted. The state is per mock database and per viewer.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { RecordTemplate } from '@/api/recordTemplates';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Row = RecordTemplate & { owner: string; is_active: boolean };
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const owner = () => viewer()?.key ?? 'anon';
const dto = (r: Row): RecordTemplate => ({ id: r.id, register_key: r.register_key, name: r.name, record_type: r.record_type, data: r.data, created_at: r.created_at });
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

// FT-40 (0.15.8074): the template gallery. One shared list per mock database; PUT needs the settings-admin viewer, a reason and If-Match, and is audited
// upstream in the real API. Entries are switched off, never deleted from history (remove here only mirrors the settings save of a shorter list).
type GState = { entries: import('@/api/recordTemplates').GalleryEntry[]; version: number; updated_at: string | null };
const gstates = new WeakMap<Db, GState>();
const GS = (): GState => { const d = db(); let s = gstates.get(d); if (!s) { s = { entries: [], version: 1, updated_at: null }; gstates.set(d, s); } return s; };
const canEditGallery = () => viewer()?.key === 'pm';

export const recordTemplateGalleryHandlers = [
  http.get(`${B}/record-templates/gallery`, () => {
    const g = guard(); if (g) return g;
    const s = GS();
    const entries = canEditGallery() ? s.entries : s.entries.filter((e) => e.enabled);
    return HttpResponse.json({ entries, version: s.version, updated_at: s.updated_at, can_edit: canEditGallery() }, { headers: { ETag: `"${s.version}"` } });
  }),
  http.put(`${B}/record-templates/gallery`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canEditGallery()) return problem(403, 'action_forbidden', 'Forbidden');
    const s = GS();
    const m = request.headers.get('If-Match');
    if (!m) return problem(428, 'precondition_required', 'If-Match is required');
    if (m !== `"${s.version}"`) return problem(412, 'precondition_failed', 'The values changed');
    const b = (await request.json()) as { entries?: import('@/api/recordTemplates').GalleryEntry[]; reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return bad('/reason');
    if (!Array.isArray(b.entries) || b.entries.length > 60) return bad('/entries');
    const seen = new Set<string>();
    for (const e of b.entries) {
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(e.code) || seen.has(e.code)) return bad('/entries/code');
      seen.add(e.code);
      if (!e.title_en?.trim() || !e.title_ar?.trim()) return bad('/entries/title_en');
      if (!/^[a-z][a-z0-9_-]{0,80}$/.test(e.register_key ?? '')) return bad('/entries/register_key');
      if (!e.data || typeof e.data !== 'object' || Array.isArray(e.data)) return bad('/entries/data');
    }
    s.entries = b.entries.map((e) => ({ ...e, desc_en: e.desc_en ?? '', desc_ar: e.desc_ar ?? '', record_type: e.record_type ?? null, enabled: e.enabled ?? true }));
    s.version += 1;
    s.updated_at = new Date().toISOString();
    return HttpResponse.json({ entries: s.entries, version: s.version, updated_at: s.updated_at, can_edit: true }, { headers: { ETag: `"${s.version}"` } });
  }),
];
