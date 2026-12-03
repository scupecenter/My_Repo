// MSW handlers of the history of the settings (contract 0.15.940, SL-4), in memory like the real API: everyone signed in reads the switches, the System Admin of the mock (key pm) changes
// them, and the history of a setting is its audit rows. The mock keeps a few seeded rows (the training mode, the table display) and records a row for each change of the switches.
// A key that names a secret returns no rows. The switch is on by default.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { SettingHistoryItem } from '@/api/types';
import { db, stepUpValid, viewer, type Db } from './db';
import { guard, problem, stepUp } from './handlers';
import { uid } from './ids';

const B = API_BASE;
type Ref = { id: string; display_name: string; employee_id: string | null };
type Cfg = { enabled: boolean; restore: boolean; rows: number; version: number; updated_at: string | null; updated_by: Ref | null };
type State = { cfg: Cfg; rows: SettingHistoryItem[]; seq: number };
const states = new WeakMap<Db, State>();
const ref = (name: string, emp: string): Ref => ({ id: uid(emp), display_name: name, employee_id: emp });
const seed = (): SettingHistoryItem[] => [
  { id: 5, at: '2026-11-25T09:00:00Z', action: 'calendar_official_confirmed', setting: 'calendar.official_confirmed', reason: 'Calendar 2026 confirmed for planning', actor: ref('Mock Admin', '1001'),
    before: { confirmed: false }, after: { confirmed: true }, changes: [{ field: 'confirmed', before: false, after: true }] },
  { id: 4, at: '2026-11-22T09:00:00Z', action: 'cal_reminder_days_set', setting: 'calendar.tentative_reminder_days', reason: 'Remind earlier before tentative holidays', actor: ref('Mock Admin', '1001'),
    before: { days: 14 }, after: { days: 21 }, changes: [{ field: 'days', before: 14, after: 21 }] },
  { id: 3, at: '2026-11-20T09:00:00Z', action: 'training_mode_update', setting: 'ui.training_mode', reason: 'Training week for the new site engineers', actor: ref('Mock Admin', '1001'),
    before: { on: true, text_en: 'Practice data', text_ar: 'بيانات تجريبية' }, after: { on: false, text_en: '', text_ar: '' },
    changes: [{ field: 'on', before: true, after: false }, { field: 'text_ar', before: 'بيانات تجريبية', after: '' }, { field: 'text_en', before: 'Practice data', after: '' }] },
  { id: 2, at: '2026-11-18T09:00:00Z', action: 'training_mode_update', setting: 'ui.training_mode', reason: 'Start of the training week', actor: ref('Mock Admin', '1001'),
    before: { on: false, text_en: '', text_ar: '' }, after: { on: true, text_en: 'Practice data', text_ar: 'بيانات تجريبية' },
    changes: [{ field: 'on', before: false, after: true }, { field: 'text_ar', before: '', after: 'بيانات تجريبية' }, { field: 'text_en', before: '', after: 'Practice data' }] },
  { id: 1, at: '2026-11-10T09:00:00Z', action: 'table_display_update', setting: 'table.display', reason: 'Roomier rows for the site office', actor: ref('Mock Admin', '1001'),
    before: null, after: { row_pad: 'comfortable' }, changes: [{ field: 'row_pad', before: undefined, after: 'comfortable' }] },
];
const S = (): State => { const d = db(); let s = states.get(d); if (!s) { s = { cfg: { enabled: true, restore: true, rows: 20, version: 1, updated_at: null, updated_by: null }, rows: seed(), seq: 100 }; states.set(d, s); } return s; };
const isAdmin = () => viewer()?.key === 'pm';
const me = (): Ref | null => { const v = viewer(); return v ? { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } : null; };
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const view = () => ({ ...S().cfg, can_edit: isAdmin() });

export const settingHistoryHandlers = [
  http.get(`${B}/settings/setting-history`, () => { const g = guard(); if (g) return g; const j = view(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/setting-history`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json().catch(() => ({}))) as { enabled?: unknown; restore?: unknown; rows?: unknown; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.restore !== 'boolean') errs.push({ path: '/restore', code: 'required' });
    if (!Number.isInteger(b.rows) || (b.rows as number) < 5 || (b.rows as number) > 200) errs.push({ path: '/rows', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    const s = S();
    if (Number(h.replace(/"/g, '')) !== s.cfg.version) return problem(412, 'precondition_failed', 'Changed by someone else; reload');
    if (!stepUpValid()) return stepUp();
    if (s.cfg.enabled === b.enabled && s.cfg.restore === b.restore && s.cfg.rows === b.rows) return problem(409, 'invalid_transition', 'These are already the history settings in force.');
    const before = { enabled: s.cfg.enabled, restore: s.cfg.restore, rows: s.cfg.rows };
    const after = { enabled: b.enabled as boolean, restore: b.restore as boolean, rows: b.rows as number };
    Object.assign(s.cfg, { ...after, version: s.cfg.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    s.rows.unshift({ id: ++s.seq, at: s.cfg.updated_at!, action: 'setting_history_update', setting: 'settings.history', reason: String(b.reason).trim(), actor: me(), before, after,
      changes: (Object.keys(after) as (keyof typeof after)[]).filter((k) => before[k] !== after[k]).map((field) => ({ field, before: before[field], after: after[field] })) });
    const j = view();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/history`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const key = (u.searchParams.get('key') ?? '').trim();
    if (!key || key.length > 120) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/key', code: 'invalid' }] });
    const s = S();
    const secret = /(secret|token|password)/i.test(key);
    const lim = Math.min(Math.max(Number(u.searchParams.get('limit') ?? s.cfg.rows) || s.cfg.rows, 1), 200);
    const items = !s.cfg.enabled || secret ? [] : s.rows.filter((r) => r.setting === key).slice(0, lim);
    return HttpResponse.json({ key, enabled: s.cfg.enabled, restore: s.cfg.restore, items });
  }),
];
