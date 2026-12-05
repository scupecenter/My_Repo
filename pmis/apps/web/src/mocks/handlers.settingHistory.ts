import { HttpResponse, http } from 'msw';
import { API_BASE } from '@/api/client';
import { problem } from './handlers';

const B = API_BASE.replace(/\/$/, '');
const ok = (d: Parameters<typeof HttpResponse.json>[0]) => HttpResponse.json(d);
const rows = () => [
  { id: 1, setting: 'ui.training_mode', at: '2026-11-29T10:00:00Z', actor: 'emp-42', reason: 'Practice data back', changes: [{ field: 'on', before: false, after: true }, { field: 'text_en', before: '', after: 'Practice data' }, { field: 'text_ar', before: '', after: '' }], before: { on: true, text_en: 'Practice data', text_ar: '' }, after: { on: false, text_en: '', text_ar: '' } },
  { id: 2, setting: 'ui.training_mode', at: '2026-11-29T09:00:00Z', actor: 'emp-42', reason: 'Turn it off', changes: [{ field: 'on', before: true, after: false }], before: { on: true, text_en: 'Practice data', text_ar: '' }, after: { on: false, text_en: '', text_ar: '' } },
  { id: 3, setting: 'ui.training_mode', at: '2026-11-28T09:00:00Z', actor: 'emp-42', reason: 'No audit', changes: [], before: null, after: null },
  { id: 4, setting: 'calendar.tentative_reminder_days', at: '2026-11-29T10:00:00Z', actor: 'emp-42', reason: 'More notice', changes: [{ field: 'value', before: 14, after: 21 }], before: { value: 14 }, after: { value: 21 } },
  { id: 5, setting: 'calendar.official_confirmed', at: '2026-11-29T10:00:00Z', actor: 'emp-42', reason: 'Confirmed', changes: [{ field: 'confirmed', before: false, after: true }], before: { confirmed: false }, after: { confirmed: true } },
  { id: 6, setting: 'security.locks', at: '2026-11-29T10:00:00Z', actor: 'emp-42', reason: 'Sharing back on', changes: [{ field: 'block_public_sharing', before: true, after: false }], before: { block_public_sharing: true, disable_export: false }, after: { block_public_sharing: false, disable_export: false } },
];

const seed = () => ({ settings: { enabled: true, restore: true, rows: 100 }, rows: rows() });

export const settingHistoryHandlers = [
  http.get(`${B}/settings/setting-history`, () => ok(seed().settings)),
  http.put(`${B}/settings/setting-history`, async ({ request }) => {
    const raw = await request.json().catch(() => null);
    const b = (raw as { body?: Record<string, unknown> } | null)?.body;
    if (!b) return new Response(null, { status: 422 });
    if (b.rows === 0) return problem(422, 'validation_failed', 'Validation failed');
    return ok({ ...seed().settings, ...b, version: 7 });
  }),
  http.get(`${B}/settings/history`, ({ request }) => {
    const key = new URL(request.url).searchParams.get('key');
    return ok({ key, items: rows().filter((r) => r.setting === key) });
  }),
];
