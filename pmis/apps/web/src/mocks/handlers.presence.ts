// MSW handlers of the soft "… is editing this record" notice (contract 0.15.246, migration 0345, item 17). Like the API: the heartbeat keeps
// the caller's row fresh (2 minutes), stop removes it, the list shows the other current editors. The state is per mock database.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { viewer } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Row = { user: string; name: string; employee_id: string | null; kind: string; entity: string; started: number; seen: number; reg?: string; label?: string; away?: boolean; field?: string | null };
// localStorage-backed, so the state survives the full page loads of the dev-server visual check (each vitest file has its own storage).
const LS = 'pmis.mock.presence';
const S = (): Row[] => {
  try { return JSON.parse(globalThis.localStorage?.getItem(LS) ?? '[]') as Row[]; } catch { return []; }
};
const put = (rows: Row[]) => { try { globalThis.localStorage?.setItem(LS, JSON.stringify(rows)); } catch { /* blocked storage */ } };
const FRESH = 2 * 60_000;
const invalid = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });

export const presenceHandlers = [
  http.post(`${B}/presence/editing`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { kind?: string; entity_id?: string; field?: string | null };
    if ((b.kind !== 'record' && b.kind !== 'task') || !b.entity_id) return invalid(b.kind !== 'record' && b.kind !== 'task' ? '/kind' : '/entity_id');
    // 0.15.1381: the optional field the editor is on (a register grid cell edit sends it)
    if (b.field !== undefined && b.field !== null && (typeof b.field !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(b.field))) return invalid('/field');
    const v = viewer()!;
    const now = Date.now();
    const rows = S().filter((r) => now - r.seen < FRESH);
    const hit = rows.find((r) => r.user === v.key && r.kind === b.kind && r.entity === b.entity_id);
    if (hit) { hit.seen = now; hit.field = b.field ?? null; } else rows.push({ user: v.key, name: v.name, employee_id: v.employee_id ?? null, kind: b.kind, entity: b.entity_id, started: now, seen: now, field: b.field ?? null });
    put(rows);
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/presence/editing/stop`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { kind?: string; entity_id?: string };
    const v = viewer()!;
    put(S().filter((r) => !(r.user === v.key && r.kind === b.kind && r.entity === b.entity_id)));
    return HttpResponse.json({ ok: true });
  }),
  // Test-only: plant another editor's row (the dev-server visual check cannot hold two sessions in one browser).
  http.post(`${B}/__mock/presence-seed`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { kind?: string; entity_id?: string; name?: string; register?: string; record_label?: string; away?: boolean; field?: string };
    const rows = S();
    rows.push({ user: '__other', name: b.name ?? 'Demo User 02', employee_id: '1102', kind: b.kind ?? 'record', entity: String(b.entity_id), started: Date.now(), seen: Date.now(), reg: b.register, label: b.record_label, away: b.away === true, field: b.field ?? null });
    put(rows);
    return HttpResponse.json({ ok: true });
  }),
  // Who is working (0.15.1372): the register roster, like `edit_presence_register`: fresh editors of the register's records, never the
  // caller, oldest first. Rows carry the register key only when planted by the seed (a plain heartbeat does not say which register).
  http.get(`${B}/presence/editing/register`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const key = u.searchParams.get('key');
    if (!key) return invalid('/key');
    const now = Date.now(), v = viewer()!;
    const editors = S().filter((r) => r.kind === 'record' && r.reg === key && r.user !== v.key && now - r.seen < FRESH)
      .sort((a, b2) => a.started - b2.started)
      .map((r) => ({ id: r.user, display_name: r.name, employee_id: r.employee_id, record_id: r.entity, record_label: r.label ?? r.entity, since: new Date(r.started).toISOString(), away: r.away === true, field: r.field ?? null }));
    return HttpResponse.json({ editors });
  }),
  http.get(`${B}/presence/editing`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const kind = u.searchParams.get('kind'), entity = u.searchParams.get('entity_id');
    const now = Date.now(), v = viewer()!;
    const editors = S().filter((r) => r.kind === kind && r.entity === entity && r.user !== v.key && now - r.seen < FRESH)
      .map((r) => ({ id: r.user, display_name: r.name, employee_id: r.employee_id, since: new Date(r.started).toISOString(), field: r.field ?? null }));
    return HttpResponse.json({ editors });
  }),
];
