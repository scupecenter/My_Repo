import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import { guard } from './handlers';

/** Unified Document & Template Engine mock (12703): catalogue, settings, schedules, jobs and audit. */
const SETTINGS = {
  enabled: true, template_generation: true, import_enabled: true, master_import_enabled: true,
  export_enabled: true, scheduled_exports_enabled: true, unattended_schedules: true,
  require_preview_before_apply: true, require_approval: true, allow_rollback: true,
  rollback_window_hours: 720, mapping_wizard_enabled: true, mapping_min_score_percent: 72,
  cleanup_whitespace: true, cleanup_dates: true, cleanup_lists: true, max_preview_rows: 200,
  max_schedules_per_user: 50, schedule_min_interval_hours: 1, audit_retention_days: 365,
  job_retention_days: 180, notify_on_done: true, notify_on_failure: true, version: 1, can_edit: true,
};
let settings = { ...SETTINGS };
let schedules: Record<string, unknown>[] = [];

export const documentEngineHandlers = [
  http.get(`${B}/document-engine/catalogue`, () => guard() ?? HttpResponse.json({
    settings,
    templates: [{ template_id: 'TPL-RISKS', name_en: 'Risks register', name_ar: 'سجل المخاطر', register_key: 'risks', stream: null, current_version: 3 }],
    import_profiles: [], template_kinds: [],
    export_kinds: [{ key: 'master', label_en: 'Master export', formats: ['xlsx'] }],
    legacy_doors: [{ key: 'templates', route: '/templates', role: 'register template catalogue' }],
    lifecycle: ['generated', 'uploaded', 'security_checked', 'preview', 'awaiting_approval', 'applying', 'applied', 'exported', 'rolled_back'],
  })),
  http.get(`${B}/settings/document-engine`, () => guard() ?? HttpResponse.json(settings)),
  http.put(`${B}/settings/document-engine`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const body = (await request.json()) as Record<string, unknown>;
    const { reason: _reason, ...value } = body;
    settings = { ...settings, ...value, version: settings.version + 1 };
    return HttpResponse.json(settings);
  }),
  http.get(`${B}/document-engine/schedules`, () => guard() ?? HttpResponse.json({ items: schedules, legacy_export_schedules: [] })),
  http.post(`${B}/document-engine/schedules`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const body = (await request.json()) as Record<string, unknown>;
    const row = {
      id: crypto.randomUUID(), format: null, weekday: null, month_day: null, enabled: true, unattended: true,
      next_run_at: '2026-12-24T06:00:00.000Z', last_run_at: null, last_error: null, run_count: 0, version: 1, ...body,
    };
    schedules = [...schedules, row];
    return HttpResponse.json(row, { status: 201 });
  }),
  http.delete(`${B}/document-engine/schedules/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    schedules = schedules.filter((s) => s.id !== params.id);
    return HttpResponse.json({ deleted: params.id });
  }),
  http.post(`${B}/document-engine/schedules/:id/run`, ({ params }) =>
    guard() ?? HttpResponse.json({ schedule_id: params.id, mode: 'async', job: { id: crypto.randomUUID() } }, { status: 202 })),
  http.get(`${B}/document-engine/jobs`, () => guard() ?? HttpResponse.json({ items: [] })),
  http.get(`${B}/document-engine/audit`, () => guard() ?? HttpResponse.json({ items: [] })),
];
