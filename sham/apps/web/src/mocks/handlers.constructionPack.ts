// MSW handlers of the construction pack (contract 0.15.9927). Like the real API: the settings are off by
// default, saving needs an admin and a reason, and while the pack is off its record doors answer not found.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { CONSTRUCTION_PACK_SEED, type ConstructionPackSettings } from '@/api/contractLifecycle';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
const isAdmin = () => viewer()?.key === 'pm';
type State = { settings: ConstructionPackSettings; version: number; records: Record<string, Record<string, unknown>[]> };
const states = new WeakMap<Db, State>();
const S = (): State => {
  const d = db(); let s = states.get(d);
  if (!s) { s = { settings: { ...CONSTRUCTION_PACK_SEED }, version: 0, records: {} }; states.set(d, s); }
  return s;
};
const KEYS = Object.keys(CONSTRUCTION_PACK_SEED);
const invalid = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid' }] });

export const constructionPackHandlers = [
  http.get(`${B}/construction/settings`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.put(`${B}/construction/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    const b = (await request.json()) as { settings?: Record<string, unknown>; reason?: string; version?: number | null };
    if (!b.settings || typeof b.settings.enabled !== 'boolean' || Object.keys(b.settings).some((k) => !KEYS.includes(k))) return invalid('/settings');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    const s = S();
    if (b.version != null && b.version !== s.version) return problem(412, 'precondition_failed', 'The settings changed; reload and retry');
    s.settings = { ...CONSTRUCTION_PACK_SEED, ...(b.settings as Partial<ConstructionPackSettings>) };
    s.version += 1;
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.get(`${B}/construction/deadlines`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({
      eot_notice_overdue: 0, eot_response_overdue: 0, claim_notice_overdue: 0, recovery_overdue: 0,
      hse_action_overdue: 0, final_account_overdue: 0, ltifr: null, ltifr_target: s.settings.hse_ltifr_target,
    });
  }),
  http.get(`${B}/construction`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({
      settings: s.settings,
      delay_recovery: s.records.delay_recovery ?? [], claims: s.records.claim ?? [],
      eot_notices: s.records.eot_notice ?? [], hse_events: s.records.hse_event ?? [],
      final_accounts: s.records.final_account ?? [],
    });
  }),
  http.post(`${B}/construction/:kind`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const s = S();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    const kind = String(params.kind);
    if (!['delay_recovery', 'claim', 'eot_notice', 'hse_event', 'final_account'].includes(kind)) return invalid('/kind');
    const b = (await request.json()) as { record?: Record<string, unknown>; reason?: string };
    if (!b.record?.code || !b.record?.title_en) return invalid('/record');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    const rows = (s.records[kind] ??= []);
    const at = rows.findIndex((r) => r.code === b.record!.code);
    const version = at >= 0 ? Number(rows[at]!.version ?? 1) + 1 : 1;
    const row = { id: `99270000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`, ...b.record, version };
    if (at >= 0) rows[at] = { ...rows[at], ...row }; else rows.push(row);
    return HttpResponse.json({ id: row.id, version });
  }),
];
