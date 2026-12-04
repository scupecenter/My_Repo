/**
 * History of a setting (SL-4, contract 0.15.940): which settings each section of Settings holds, and which of them can be restored through their own save.
 * A restore is that save sent again with the old value: the screen reads the setting (its version), keeps the fields the save takes, puts the old values in and sends it with a reason.
 */
export const SECTION_KEYS: Readonly<Record<string, readonly string[]>> = {
  'workflow/freeze': ['workflow.structural_freeze'],
  'workflow/idle': ['tasks.idle_alert'],
  'workflow/board': ['kanban.wip_limits'],
  'registers/gecol': ['gecol.order_warnings'],
  'registers/team-scope': ['team_scope_match'],
  'registers/recycle': ['recycle_bin.settings'],
  'documents/archive': ['library.archive'],
  'documents/media': ['media.geotag', 'media.gallery'],
  'data/imports': ['imports.async_rows', 'imports.upload_policy', 'imports.duplicate_rows', 'imports.match', 'imports.master_order_status_derived', 'templates.change_notice'],
  'data/historical': ['load.historical_waiver'],
  'data/quality': ['data_quality.report'],
  'data/reset': ['data_reset.settings'],
  'data/export': ['export.unattended', 'master_export.schedules'],
  'data/training': ['ui.training_mode'],
  'sla/calendar': ['calendar.official_confirmed', 'calendar.tentative_reminder_days'],
  'alerts/policy': ['notifications.policy', 'notifications.escalation'],
  'alerts/mail': ['mail.policy', 'mail.notification_kinds', 'mail.retention_days', 'mail.cap_per_recipient_per_hour', 'mail.retry_minutes'],
  'alerts/outbound': ['integrations.outbound_enabled'],
  'security/retention': ['logs.retention'],
  'security/dlp': ['dlp'],
  'security/locks': ['security.locks', 'security.download_locks'],
  'security/limits': ['ops.limits'],
  'security/alerts': ['security_alerts'],
  'security/support': ['security.support_access'],
  'security/newdevice': ['security.new_device_code'],
  'security/passkeys': ['security.passkeys'],
  'screens/dashboard': ['dashboard.settings', 'dashboard.health_bands', 'dashboard.snapshot_weekday', 'dashboard.forecast_window_weeks', 'dashboard.progress_rag', 'dashboard.forecast_method', 'dashboard.curve_source', 'dashboard.custom_widgets', 'dashboard.flow', 'dashboard.tab_activities', 'dashboard.finance_readers', 'dashboard.target_policy', 'dashboard.exclude_overrides', 'dashboard.pipeline_variant', 'dashboard.site_complexity_weighting', 'dashboard.snapshot_every_days', 'dashboard.snapshot_catchup_days', 'dashboard.health_approved_factors'],
  'screens/tables': ['table.display'],
  'screens/daily-plan': ['daily_plan.settings'],
  'screens/goals': ['dashboard.goals'],
  'screens/pm-schedules': ['pm.schedules'],
  'screens/login': ['ui.login_page'],
  'screens/interface': ['ui.features'],
  'screens/history': ['settings.history'],
  'alerts/access-requests': ['access_request.texts'],
  'alerts/threads': ['comments.threads'],
  'alerts/expiry': ['expiry.radar'],
  'registers/contractors': ['contractors.performance', 'warranty.default_months'],
  'registers/derive': ['derive.rules'],
  'data/mapping': ['template_mapping.save'],
  'data/structure': ['registers.structure_change'],
  'screens/capacity': ['capacity.plan'],
  'screens/finance-hub': ['finance.budgets'],
};

/** The setting's own save, for the ones whose body is its stored value with a reason. The Security tab has none: its history is view only. */
export const RESTORE_PATH: Readonly<Record<string, string>> = {
  'workflow.structural_freeze': '/settings/structural-freeze',
  'tasks.idle_alert': '/settings/idle-task-alert',
  'kanban.wip_limits': '/settings/kanban-wip',
  'gecol.order_warnings': '/settings/gecol-order-warnings',
  'team_scope_match': '/settings/team-scope-match',
  'library.archive': '/settings/library-archive',
  'imports.upload_policy': '/settings/imports/upload-policy',
  'imports.duplicate_rows': '/settings/duplicate-rows',
  'data_quality.report': '/settings/data-quality',
  'ui.training_mode': '/settings/training-mode',
  'notifications.policy': '/settings/notification-policy',
  'mail.policy': '/settings/mail-policy',
  'dashboard.settings': '/settings/dashboard',
  'dashboard.health_bands': '/settings/dashboard/health-bands',
  'dashboard.forecast_window_weeks': '/settings/dashboard/forecast-window',
  'dashboard.progress_rag': '/settings/dashboard/progress-rag',
  'dashboard.goals': '/settings/goals',
  'table.display': '/settings/table-display',
  'daily_plan.settings': '/settings/daily-plan',
  'ui.login_page': '/settings/login-page',
  'settings.history': '/settings/setting-history',
  'media.geotag': '/media/geo/settings',
  'export.unattended': '/exports/unattended',
  'notifications.escalation': '/admin/notification-escalation',
  'access_request.texts': '/access-requests/texts',
  'comments.threads': '/settings/comment-threads',
  'contractors.performance': '/settings/contractor-performance',
  'warranty.default_months': '/settings/warranty-default-months',
  'registers.structure_change': '/settings/structure-policy',
  'capacity.plan': '/settings/capacity-plan',
  'finance.budgets': '/settings/finance-budgets',
  'dashboard.snapshot_weekday': '/settings/dashboard/snapshot-schedule',
  'dashboard.forecast_method': '/settings/dashboard/forecast-method',
  'dashboard.curve_source': '/settings/dashboard/curve-source',
  'dashboard.custom_widgets': '/settings/dashboard/custom-widgets',
  'dashboard.flow': '/settings/dashboard/flow',
  'dashboard.tab_activities': '/settings/dashboard/tab-activities',
  'dashboard.target_policy': '/settings/dashboard-target-policy',
};


/**
 * Keys with no restore path (SET-PROP-9, 2026-12-04): each was checked against its own save (GET fields vs the strict PUT body vs the audit row's before).
 * A restore sends restoreBody(current GET, audit before) to the setting's own PUT, so a key gets a path only when every field the GET returns
 * (besides SERVER_ONLY) is a field the PUT takes and the audit before shares at least one of them. The rest stay history-only, for these reasons:
 *
 * Security tab, view only by design (the tab never offers restore; each of these HAS its own save):
 * - logs.retention (/settings/log-retention), dlp (/settings/dlp/versions), security.locks (/settings/security-locks),
 *   security.download_locks (/settings/download-locks), ops.limits (/settings/ops-limits), security_alerts (/settings/security-alerts),
 *   security.support_access (/settings/support-access), security.new_device_code (/settings/new-device-code), security.passkeys (/settings/passkeys).
 *
 * No save of their own (seeded rows read straight from the database by jobs or SQL functions; nothing writes them from Settings):
 * - imports.master_order_status_derived (guarded: only definer code writes it, 0143), mail.retention_days, mail.cap_per_recipient_per_hour,
 *   mail.retry_minutes (seeded rows read by log_setting(), 0055), dashboard.snapshot_every_days (unused since migration 0046),
 *   dashboard.snapshot_catchup_days and dashboard.health_approved_factors (seeded rows read by calc_setting(), 0046/0058),
 *   dashboard.site_complexity_weighting and dashboard.exclude_overrides (read by calc_setting(), no writer; exclude_overrides is also a per-request parameter).
 *
 * A save exists, but the restore mechanism cannot use it as it stands (each needs a code change first, not a RESTORE_PATH line):
 * - imports.async_rows: GET adds default_async_rows/min/max, strict PUT takes only {async_rows, reason} (imports-settings.service.ts).
 * - imports.match: GET adds defaults, strict PUT takes only {auto, review, gap, reason}.
 * - templates.change_notice: GET adds default_days/min/max, strict PUT takes only {enabled, days, reason}.
 * - load.historical_waiver: GET is a computed state (open, cutoff_date, opened_at, expires_at, days_left, window_days, opened_by, reason, closed_at,
 *   closed_how, can_manage) with no version, and the strict PUT takes only {open, cutoff_date, reason} with no If-Match.
 * - data_reset.settings: no GET on the PUT path (PUT /settings/data-reset/settings exists, GET does not; GET /settings/data-reset returns the request state).
 * - master_export.schedules: GET returns a list {items} with no version, PUT saves one schedule with no version and no reason, and the audit row is
 *   entity_type 'export_schedule', not 'setting', so setting_history() finds no rows at all.
 * - calendar.official_confirmed: GET adds confirmed_at/confirmed_by/blockers, strict PUT takes only {confirmed, date?, reason}.
 * - calendar.tentative_reminder_days: the audit row writes {value: n}, not {reminder_days: n}, so restoreBody finds no shared field; GET has no version either.
 * - mail.notification_kinds: GET adds unknown_kinds, strict PUT takes only {kinds, reason}.
 * - dashboard.finance_readers: GET adds roles, strict PUT takes only {enabled, role_codes, reason}.
 * - dashboard.pipeline_variant: PUT /dashboard/pipeline-variant takes {variant, reason} with no version, and there is no GET for it (the variant only
 *   appears inside GET /dashboard meta, with no version).
 * - pm.schedules: GET adds today, strict PUT takes only {schedules, reason}.
 * - ui.features: the audit row's before is the sections object itself, not {sections}, so restoreBody finds no shared field.
 * - expiry.radar: GET adds candidates and enriched registers (names, labels), PUT takes only {enabled, registers: [{register_key, field, lead_days}]}.
 * - derive.rules: GET adds registers, strict PUT takes only {rules, reason}.
 * - media.gallery: GET adds thumbnails_available, strict PUT takes only the gallery fields and reason.
 * - recycle_bin.settings: GET /recycle-bin lists the voided records; the save is PUT /recycle-bin/retention, a different path, and restore needs one path for both.
 * - template_mapping.save: GET returns a catalogue {fields, master_columns, tasks} with no version; the save is POST /template-mapping, not PUT.
 * - integrations.outbound_enabled: GET /settings/integrations/outbound returns the overview; the save is PUT /settings/integrations/outbound/enabled, a different path.
 * The general unblocker for the strict-PUT cases is a per-key field list for the restore body (RESTORE_FIELDS), or a GET that returns only the save's fields;
 * the path-mismatch cases need a GET on the save's path (or a PUT on the read's path).
 */

/** What a read of a setting adds to its value: not part of the body of the save. */
const SERVER_ONLY = new Set(['version', 'can_edit', 'can_write', 'catalogue', 'updated_at', 'updated_by']);

/** The body of the restore: every field the save takes (the fields of the current read), with the old value where the old row has one. Null when the old row shares no field with the setting. */
export function restoreBody(current: Record<string, unknown>, old: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!old) return null;
  const out: Record<string, unknown> = {};
  let shared = 0;
  for (const k of Object.keys(current)) {
    if (SERVER_ONLY.has(k)) continue;
    if (k in old) { out[k] = old[k]; shared += 1; } else out[k] = current[k];
  }
  return shared > 0 ? out : null;
}

export interface FieldChange { field: string; before: unknown; after: unknown }

/** What the restore changes against the setting in force, field by field. */
export function restoreChanges(current: Record<string, unknown>, body: Record<string, unknown>): FieldChange[] {
  return Object.keys(body).filter((k) => JSON.stringify(body[k]) !== JSON.stringify(current[k])).map((field) => ({ field, before: current[field], after: body[field] }));
}

export const sectionKeys = (tab: string, section: string): readonly string[] => SECTION_KEYS[`${tab}/${section}`] ?? [];
