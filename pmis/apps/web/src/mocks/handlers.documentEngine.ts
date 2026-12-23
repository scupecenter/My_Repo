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
    templates: [{ template_id: 'TPL-RISKS', name_en: 'Risks register', name_ar: 'سجل المخاطر', register_key: 'risks', stream: null, template_kind: 'register', current_version: 3 }],
    import_profiles: [], template_kinds: [],
    export_kinds: [{ key: 'master', label_en: 'Master export', formats: ['xlsx'] }],
    legacy_doors: [{ key: 'templates', route: '/templates', role: 'register template catalogue' }],
    lifecycle: ['generated', 'uploaded', 'security_checked', 'preview', 'awaiting_approval', 'applying', 'applied', 'exported', 'rolled_back'],
  })),
  http.get(`${B}/settings/document-engine`, () => guard() ?? HttpResponse.json(settings)),
  http.put(`${B}/settings/document-engine`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const body = (await request.json()) as Record<string, unknown>;
    const value = { ...body };
    delete value.reason;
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
  http.post(`${B}/document-engine/templates/:templateId/wizard`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const form = await request.formData();
    if (form.get('mode') === 'file') {
      return new HttpResponse(new Blob(['cleaned'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), {
        headers: { 'Content-Disposition': `attachment; filename="${String(params.templateId)}_cleaned_2026-12-23.xlsx"` },
      });
    }
    const mapping = form.get('mapping') ? JSON.parse(String(form.get('mapping'))) as Record<string, number | null> : {};
    const base = [
      { code: 'site_code', header: 'Site Code', source: 0, source_header: 'Site ID', how: 'alias', score: 1 },
      { code: 'region', header: 'Region', source: 1, source_header: 'Region', how: 'exact', score: 1 },
      { code: 'visit_date', header: 'Visit Date', source: 2, source_header: 'Visit date', how: 'similar', score: 0.9 },
    ];
    return HttpResponse.json({
      template_id: params.templateId, sheet: 'Sheet1', header_row: 1, rows: 2,
      settings: { mapping_wizard_enabled: true, mapping_min_score_percent: 72, cleanup_whitespace: true, cleanup_dates: true, cleanup_lists: true },
      mapping: base.map((m) => (m.code in mapping
        ? { ...m, source: mapping[m.code] ?? null, source_header: mapping[m.code] === null ? null : ['Site ID', 'Region', 'Visit date'][mapping[m.code] as number] ?? null }
        : m)),
      source_headers: ['Site ID', 'Region', 'Visit date', 'Notes'],
      unmapped_source: [{ index: 3, header: 'Notes' }],
      fixes: [
        { kind: 'whitespace', count: 2, examples: [{ kind: 'whitespace', before: ' Tripoli ', after: 'Tripoli' }] },
        { kind: 'date', count: 1, examples: [{ kind: 'date', before: '23/12/2026', after: '2026-12-23' }] },
      ],
      unmatched_values: [{ column: 'region', value: 'Tripol', count: 1, suggestions: [{ option: 'Tripoli', score: 0.92 }] }],
    });
  }),
  http.get(`${B}/document-engine/jobs`, () => guard() ?? HttpResponse.json({ items: [] })),
  http.get(`${B}/document-engine/audit`, () => guard() ?? HttpResponse.json({ items: [] })),
];
