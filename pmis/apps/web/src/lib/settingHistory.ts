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
};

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
