// MSW handlers of the paste templates (C5-16, contract 0.15.10563). Like the real API: per person,
// at most 20 templates, at most 500 names each, same name + kind replaces the names.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { PasteTemplate } from '@/api/pasteTemplates';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Row = PasteTemplate & { owner: string };
const states = new WeakMap<Db, Row[]>();
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = []; states.set(d, s); } return s; };
let seq = 0;
const owner = () => viewer()?.key ?? 'anon';
const dto = (r: Row): PasteTemplate => ({ id: r.id, kind: r.kind, name: r.name, names: r.names, version: r.version, updated_at: r.updated_at });
const bad = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });
const KINDS = ['site', 'contractor', 'user', 'stakeholder', 'risk'];

export const pasteTemplateHandlers = [
  http.get(`${B}/paste-templates`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(S().filter((r) => r.owner === owner()).map(dto));
  }),
  http.post(`${B}/paste-templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { kind?: string; name?: string; names?: string[] };
    const name = (b.name ?? '').trim();
    if (!b.kind || !KINDS.includes(b.kind)) return bad('/kind');
    if (!name || name.length > 100) return bad('/name');
    if (!Array.isArray(b.names) || b.names.length < 1 || b.names.length > 500 || !b.names.every((x) => typeof x === 'string' && x.trim().length >= 1 && x.trim().length <= 200)) return bad('/names');
    const mine = S().filter((r) => r.owner === owner());
    const existing = mine.find((r) => r.kind === b.kind && r.name === name);
    if (!existing && mine.length >= 20) return bad('/name');
    if (existing) { existing.names = b.names; existing.version += 1; existing.updated_at = new Date().toISOString(); return HttpResponse.json(dto(existing)); }
    const r: Row = { id: `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`, kind: b.kind as PasteTemplate['kind'], name, names: b.names, version: 0, updated_at: new Date().toISOString(), owner: owner() };
    S().push(r);
    return HttpResponse.json(dto(r));
  }),
  http.delete(`${B}/paste-templates/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const rows = S(); const i = rows.findIndex((r) => r.id === String(params.id) && r.owner === owner());
    if (i < 0) return problem(404, 'not_found', 'Not found');
    rows.splice(i, 1);
    return HttpResponse.json({ removed: 1 });
  }),
];
