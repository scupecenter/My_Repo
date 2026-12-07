import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';

/** GAP2-18 (migration 8931): record retention, prepare-only; never deletes. In memory for the mock phase. */
let enabled = false;
let version = 1;
type Rule = { id: string; register_key: string; retain_days: number; name_en: string; name_ar: string; active: boolean; updated_at: string };
type Run = { id: string; status: 'computed' | 'confirmed'; counts: unknown[]; backup: { ok: boolean; max_age_hours: number; last_success: { at: string } | null }; note: string | null; created_at: string; confirmed_at: string | null };
const rules = new Map<string, Rule>();
const runs: Run[] = [];
let seq = 0;
const nid = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`;
const now = () => new Date().toISOString();
const backup = () => ({ ok: true, max_age_hours: 24, last_success: { at: now() } });

export const retentionHandlers = [
  http.get(`${B}/retention/settings`, () =>
    HttpResponse.json({ config: { enabled }, version, can_edit: true, updated_at: null })),
  http.put(`${B}/retention/settings`, async ({ request }) => {
    const b = (await request.json()) as { enabled: boolean };
    enabled = !!b.enabled;
    version += 1;
    return HttpResponse.json({ config: { enabled }, version, can_edit: true, updated_at: now() });
  }),
  http.get(`${B}/retention/rules`, () => HttpResponse.json([...rules.values()])),
  http.post(`${B}/retention/rules`, async ({ request }) => {
    if (!enabled) return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'retention is off', status: 422 }, { status: 422 });
    const b = (await request.json()) as Partial<Rule> & { register_key: string; retain_days: number; name_en: string; name_ar: string };
    const row: Rule = {
      id: rules.get(b.register_key)?.id ?? nid(), register_key: b.register_key, retain_days: b.retain_days,
      name_en: b.name_en, name_ar: b.name_ar, active: b.active ?? true, updated_at: now(),
    };
    rules.set(row.register_key, row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/retention/dry-run`, async ({ request }) => {
    if (!enabled) return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'retention is off', status: 422 }, { status: 422 });
    const b = (await request.json()) as { note?: string };
    const row: Run = {
      id: nid(), status: 'computed',
      counts: [...rules.values()].filter((r) => r.active).map((r) => ({
        register_key: r.register_key, retain_days: r.retain_days, matched: 0, oldest_updated_at: null,
      })),
      backup: backup(), note: b.note ?? null, created_at: now(), confirmed_at: null,
    };
    runs.unshift(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/retention/runs`, () => HttpResponse.json(runs)),
  http.post(`${B}/retention/confirm`, async ({ request }) => {
    const b = (await request.json()) as { run_id: string; confirm_text: string };
    if (b.confirm_text !== 'PREPARE') {
      return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'type PREPARE to confirm', status: 422 }, { status: 422 });
    }
    const row = runs.find((r) => r.id === b.run_id);
    if (!row) return HttpResponse.json({ type: 'about:blank', title: 'no_data_found', detail: 'run not found', status: 422 }, { status: 422 });
    row.status = 'confirmed';
    row.confirmed_at = now();
    return HttpResponse.json(row);
  }),
];
