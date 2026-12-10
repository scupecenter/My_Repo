/**
 * History of a setting (SL-4, contract 0.15.940): which settings each section of Settings holds, and which of them can be restored through their own save.
 * A restore is that save sent again with the old value: the screen reads the setting (its version), keeps the fields the save takes, puts the old values in and sends it with a reason.
 *
 * How a restore body is built (SET-PROP-9, full 75, 2026-12-04): a key with a RESTORE_FIELDS list sends exactly those fields, nothing the GET adds beside them
 * (the strict PUTs reject anything else with 422 `unknown_field`); a key without a list sends every field of the current read except SERVER_ONLY, as before.
 * RESTORE_FIELD_MAP names the field of the audit row that holds a PUT field when the names differ, or null when the audit row IS the value (the whole old object).
 * RESTORE_READ_PATH names the GET when it lives on another path than the save; RESTORE_METHOD names a POST save (the default is PUT). RESTORE_ARRAY_FIELDS strips
 * the read-only enrichment off the items of an array field. RESTORE_CURRENT_PICK names the object inside a GET response that is the value in force (the diff
 * is shown against it). RESTORE_TODAY_FIELDS names the fields a restore sets to the restore date, never copied from the old row (a DLP version never reaches back).
 * A field whose value is null is left out: null means "no value", and the saves take an absent optional field, never a null.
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

/** The setting's own save, for the ones whose body is its stored value with a reason. 64 of the 75 keys (SET-PROP-9, full 75, 2026-12-04); the 11 without a path are listed below. */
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
  'imports.async_rows': '/settings/imports',
  'imports.match': '/settings/imports/match',
  'templates.change_notice': '/settings/template-change-notice',
  'load.historical_waiver': '/settings/historical-waiver',
  'data_reset.settings': '/settings/data-reset/settings',
  'calendar.official_confirmed': '/settings/calendar-confirmation',
  'calendar.tentative_reminder_days': '/settings/calendar/reminder-days',
  'mail.notification_kinds': '/settings/mail-notification-kinds',
  'dashboard.finance_readers': '/settings/dashboard-finance-readers',
  'dashboard.pipeline_variant': '/dashboard/pipeline-variant',
  'pm.schedules': '/settings/pm-schedules',
  'ui.features': '/settings/ui-features',
  'expiry.radar': '/settings/expiry-radar',
  'derive.rules': '/settings/derive-rules',
  'media.gallery': '/media/settings',
  'recycle_bin.settings': '/recycle-bin/retention',
  'integrations.outbound_enabled': '/settings/integrations/outbound/enabled',
  'logs.retention': '/settings/log-retention',
  'dlp': '/settings/dlp/versions',
  'security.locks': '/settings/security-locks',
  'security.download_locks': '/settings/download-locks',
  'ops.limits': '/settings/ops-limits',
  'security_alerts': '/settings/security-alerts',
  'security.support_access': '/settings/support-access',
  'security.new_device_code': '/settings/new-device-code',
  'security.passkeys': '/settings/passkeys',
};

/**
 * The fields the save takes (besides the reason), for the keys whose GET returns more than that. A key without a list sends every field of the current
 * read except SERVER_ONLY, as before. Each list was checked against the save: the zod schema (or the database door where the service splits the body),
 * the GET dto, and the audit row's before. The two paths that answered 422 before this change are fixed here: imports.upload_policy (the GET adds
 * default_policy/policies) and mail.policy (the GET adds block_public_sharing).
 */
export const RESTORE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  'imports.async_rows': ['async_rows'],
  'imports.upload_policy': ['policy'],
  'imports.match': ['auto', 'review', 'gap'],
  'templates.change_notice': ['enabled', 'days'],
  'mail.policy': ['enabled', 'mode', 'internal_domains', 'kinds'],
  'mail.notification_kinds': ['kinds'],
  'load.historical_waiver': ['open', 'cutoff_date'],
  'calendar.official_confirmed': ['confirmed'],
  'calendar.tentative_reminder_days': ['reminder_days'],
  'dashboard.finance_readers': ['enabled', 'role_codes'],
  'dashboard.pipeline_variant': ['variant'],
  'pm.schedules': ['schedules'],
  'ui.features': ['sections'],
  'expiry.radar': ['enabled', 'registers'],
  'derive.rules': ['rules'],
  'media.gallery': ['enabled', 'snag_photos', 'include_site_documents', 'image_only', 'show_withdrawn', 'document_kinds', 'register_keys', 'exclude_doc_codes', 'page_size', 'export_max_mb', 'notify_new_photo', 'notify_min_photos', 'notify_export_ready', 'min_photos_after_hours', 'min_photos_repeat_days', 'thumbnails'],
  'data_reset.settings': ['request_expiry_minutes', 'backup_max_age_hours'],
  'recycle_bin.settings': ['retention_days'],
  'integrations.outbound_enabled': ['enabled'],
  'dlp': ['cw_months', 'te_months', 'effective_from'],
  'ops.limits': ['values'],
  'logs.retention': ['system_log_days', 'security_log_days'],
  'security.locks': ['block_public_sharing', 'disable_export'],
  'security.download_locks': ['templates', 'uploaded_files', 'generated_documents'],
  'security_alerts': ['failed_sign_ins', 'failed_by_ip', 'large_export_rows', 'new_ip', 'severity', 'email_min_severity', 'trusted_networks'],
  'security.support_access': ['enabled', 'max_hours', 'default_hours'],
  'security.new_device_code': ['enabled', 'code_minutes', 'include_admins'],
  'security.passkeys': ['enabled'],
};

/**
 * Where the audit row keeps a PUT field under another name: the value is the field of the audit row, or null when the audit row itself IS the value.
 * - calendar.tentative_reminder_days: the audit row is {value: n} (admin_set_cal_reminder_days, 0849), the save takes {reminder_days}.
 * - dashboard.pipeline_variant: the audit row is {value: 'A' | 'B'} (dash_set_pipeline_variant, 0058), the save takes {variant}.
 * - ui.features: the audit row is the sections object itself (279_ui_features.sql), the save takes {sections}.
 * - ops.limits: the audit row is the stored values map itself, {key: number} (admin_set_ops_limits, 0402), the save takes {values}.
 */
export const RESTORE_FIELD_MAP: Readonly<Record<string, Readonly<Record<string, string | null>>>> = {
  'calendar.tentative_reminder_days': { reminder_days: 'value' },
  'dashboard.pipeline_variant': { variant: 'value' },
  'ui.features': { sections: null },
  'ops.limits': { values: null },
};

/** The GET that reads the setting, when it lives on another path than the save. */
export const RESTORE_READ_PATH: Readonly<Record<string, string>> = {
  'recycle_bin.settings': '/recycle-bin',
  'integrations.outbound_enabled': '/settings/integrations/outbound',
  'dlp': '/settings/dlp',
};

/** The saves that are a POST, not a PUT. */
export const RESTORE_METHOD: Readonly<Record<string, 'POST'>> = {
  'dlp': 'POST',
};

/**
 * The fields of the items of an array field that the save takes: the GET enriches the items with read-only labels, and the save refuses them.
 * - expiry.radar: the GET adds name_en, name_ar, field_label_en and field_label_ar to every register (expiry_radar_json, 1450); the save takes only the seven fields below.
 */
export const RESTORE_ARRAY_FIELDS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'expiry.radar': { registers: ['register_key', 'field', 'lead_days', 'enabled', 'recipients', 'repeat_days', 'overdue_days'] },
};

/** The object inside a GET response that is the value in force, when the response wraps it (the diff is shown against it). */
export const RESTORE_CURRENT_PICK: Readonly<Record<string, string>> = {
  'dlp': 'current',
};

/**
 * The fields a restore sets to the restore date instead of copying from the old row.
 * - dlp: a version never reaches back (admin_publish_dlp, 0145): effective_from must be today or later, and no earlier than the latest version's date.
 *   The restore takes the later of the restore date and the latest version's effective_from, read from the GET's history. A restore is still a new version:
 *   the months are the old ones, the date is today, and the version number keeps counting.
 */
export const RESTORE_TODAY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  'dlp': ['effective_from'],
};

/**
 * Keys with no restore path (SET-PROP-9, full 75, 2026-12-04): 11 of the 75. Each was checked against its own save (GET fields vs the strict PUT body
 * vs the audit row's before). No key was given a path its save cannot honour: a restore button that answers 422 is worse than no button.
 *
 * No save of their own (9): seeded rows read straight from the database by jobs or SQL functions; nothing writes them from Settings, so there is no save
 * to send an old value through. Inventing a save for one of them would be inventing a requirement, so they stay history-only.
 * - imports.master_order_status_derived (guarded: only definer code writes it, 0143).
 * - mail.retention_days, mail.cap_per_recipient_per_hour, mail.retry_minutes (seeded rows read by log_setting(), 0055; a history row exists for
 *   mail.retention_days from the default change of 0066, but with no save there is nothing to restore through).
 * - dashboard.snapshot_every_days (unused since migration 0046: nothing reads it).
 * - dashboard.snapshot_catchup_days and dashboard.health_approved_factors (seeded rows read by calc_setting(), 0046/0058).
 * - dashboard.site_complexity_weighting and dashboard.exclude_overrides (read by calc_setting() with no writer; exclude_overrides is also a per-request parameter).
 *
 * A save exists, but the restore mechanism cannot use it as it stands (2): each needs a change to the save or to the history itself, not a RESTORE_PATH line.
 * - master_export.schedules: the save is one schedule at a time (PUT /exports/schedules takes the item, no reason, no version), the audit rows are
 *   entity_type 'export_schedule' with the schedule id, not entity_type 'setting', so setting_history() finds no rows at all — and the GET returns a list
 *   {items} with computed fields (due, next_due_at) the save refuses. Unblocker: a new migration that lets the save take a reason and writes a
 *   setting-typed audit row for the list, plus a list-aware restore (one schedule of the list, by id).
 * - template_mapping.save: the save is POST /template-mapping with {changes, reason} (a list of field changes, not the catalogue), the audit rows are
 *   entity_type 'template_mapping', not 'setting', so setting_history() finds no rows at all — and the GET returns a catalogue {fields, master_columns,
 *   tasks}, not the saved mapping. Unblocker: setting_history() must also read the template_mapping rows, and a builder must turn the audit row's
 *   {fields} back into a changes list (op upsert/deactivate per field).
 */

/** What a read of a setting adds to its value: not part of the body of the save. */
const SERVER_ONLY = new Set(['version', 'can_edit', 'can_write', 'catalogue', 'updated_at', 'updated_by']);

/** "Today" for the business (Africa/Tripoli, the same day cal_today() returns): the restore date of the RESTORE_TODAY_FIELDS. */
export function todayInTripoli(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tripoli' }).format(now);
}

/**
 * The value in force for the diff (and for the version the save checks), for the keys whose GET response does not carry it at the top level.
 * - dlp: the value in force is the GET's `current` version object (dlp_settings_json).
 * - ops.limits: the GET carries `items` (the catalogue with the value in force and is_default); the values in force are the stored ones, the items
 *   that are not the default (ops_limits_state, 0402) — the same map the save takes as `values`.
 */
export function effectiveCurrent(key: string, raw: Record<string, unknown>): Record<string, unknown> {
  if (key === 'ops.limits') {
    const values: Record<string, unknown> = {};
    for (const it of Array.isArray(raw.items) ? raw.items : []) {
      const o = it as Record<string, unknown>;
      if (o && typeof o.key === 'string' && o.is_default !== true) values[o.key] = o.value;
    }
    return { ...raw, values };
  }
  const pick = RESTORE_CURRENT_PICK[key];
  if (pick) {
    const v = raw[pick];
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  }
  return raw;
}

/** The body of the restore: every field the save takes (the fields of the current read), with the old value where the old row has one. Null when the old row shares no field with the setting. */
export function restoreBody(current: Record<string, unknown>, old: Record<string, unknown> | null, key?: string, today = todayInTripoli()): Record<string, unknown> | null {
  if (!old) return null;
  const out: Record<string, unknown> = {};
  let shared = 0;
  const fields = key ? RESTORE_FIELDS[key] : undefined;
  if (fields) {
    const map = key ? RESTORE_FIELD_MAP[key] : undefined;
    const todayFields = key ? RESTORE_TODAY_FIELDS[key] : undefined;
    const arrayFields = key ? RESTORE_ARRAY_FIELDS[key] : undefined;
    for (const field of fields) {
      if (todayFields?.includes(field)) {
        // A date the save refuses to take from the past: the later of the restore date and the latest version's date in the GET's history.
        const history = Array.isArray(current.history) ? current.history : [];
        const latest = (history[0] as Record<string, unknown> | undefined)?.effective_from;
        out[field] = typeof latest === 'string' && latest > today ? latest : today;
        continue;
      }
      const alias = map?.[field];
      let value: unknown;
      let fromOld = false;
      if (alias === null) {
        value = old;
        fromOld = true;
      } else if (alias !== undefined) {
        if (alias in old) {
          value = old[alias];
          fromOld = true;
        } else if (field in current) {
          value = current[field];
        } else {
          continue;
        }
      } else if (field in old) {
        value = old[field];
        fromOld = true;
      } else if (field in current) {
        value = current[field];
      } else {
        continue;
      }
      if (value === null || value === undefined) continue;
      const keep = arrayFields?.[field];
      if (keep && Array.isArray(value)) {
        value = value.map((item) => {
          if (!item || typeof item !== 'object') return item;
          const stripped: Record<string, unknown> = {};
          for (const k of keep) if (k in (item as Record<string, unknown>)) stripped[k] = (item as Record<string, unknown>)[k];
          return stripped;
        });
      }
      out[field] = value;
      if (fromOld) shared += 1;
    }
    return shared > 0 ? out : null;
  }
  for (const k of Object.keys(current)) {
    if (SERVER_ONLY.has(k)) continue;
    if (k in old) { out[k] = old[k]; shared += 1; } else out[k] = current[k];
  }
  return shared > 0 ? out : null;
}

export interface FieldChange { field: string; before: unknown; after: unknown }

/** What the restore changes against the setting in force, field by field. The key picks the value in force (effectiveCurrent) where the GET wraps it. */
export function restoreChanges(current: Record<string, unknown>, body: Record<string, unknown>, key?: string): FieldChange[] {
  const eff = key ? effectiveCurrent(key, current) : current;
  return Object.keys(body).filter((k) => JSON.stringify(body[k]) !== JSON.stringify(eff[k])).map((field) => ({ field, before: eff[field], after: body[field] }));
}

export const sectionKeys = (tab: string, section: string): readonly string[] => SECTION_KEYS[`${tab}/${section}`] ?? [];
