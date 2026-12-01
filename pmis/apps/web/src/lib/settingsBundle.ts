/**
 * R2-13 / SL-5: a settings bundle — one JSON file of the whole-object settings, exported from and imported back into
 * the system, with a diff before anything is written. Web only: the export reads the existing GET endpoints and the
 * import writes through the existing PUT endpoints (each with its own If-Match, reason, step-up and audit row), so no
 * permission, validation or audit logic is duplicated and no migration or contract change is needed.
 *
 * The catalogue below is the full list of what a bundle covers: every settings endpoint whose GET returns one whole document that
 * the matching PUT takes back, except the security, sign-in, lock and access-role settings. Everything else is out of the bundle on purpose (see the page note): row-based
 * settings (holidays, weight sets, SLA rule sets, alert rules, register columns and lists, document types), the
 * workflow editor, anything on the Security tab, the identity and its images, the sign-in page background images
 * (their text settings travel, the images do not), the data reset and personal per-user choices.
 */
export interface BundleEntry {
  /** The key of the setting inside the bundle file. */
  key: string;
  /** GET and PUT paths of the setting (one document, replaced as a whole). */
  get: string;
  put: string;
  /** The Settings screen where the setting lives, for the links on the page. */
  route: string;
  /** The value keys copied into the bundle and sent back to the PUT. Everything else of the GET is read-only context. */
  pick: string[];
}

export const BUNDLE_ENTRIES: readonly BundleEntry[] = [
  { key: 'notification-policy', get: '/settings/notification-policy', put: '/settings/notification-policy', route: '/admin/settings/alerts/policy', pick: ['enabled', 'timezone', 'digest_hour', 'work_days_follow_calendar', 'work_days', 'thresholds', 'columns', 'matrix'] },
  { key: 'mail-policy', get: '/settings/mail-policy', put: '/settings/mail-policy', route: '/admin/settings/alerts/mail', pick: ['enabled', 'mode', 'internal_domains', 'kinds'] },
  { key: 'mail-notification-kinds', get: '/settings/mail-notification-kinds', put: '/settings/mail-notification-kinds', route: '/admin/settings/alerts/mail', pick: ['kinds'] },
  { key: 'imports', get: '/settings/imports', put: '/settings/imports', route: '/admin/settings/data/imports', pick: ['async_rows'] },
  { key: 'imports-upload-policy', get: '/settings/imports/upload-policy', put: '/settings/imports/upload-policy', route: '/admin/settings/data/imports', pick: ['policy'] },
  { key: 'duplicate-rows', get: '/settings/duplicate-rows', put: '/settings/duplicate-rows', route: '/admin/settings/data/imports', pick: ['default', 'registers'] },
  { key: 'template-change-notice', get: '/settings/template-change-notice', put: '/settings/template-change-notice', route: '/admin/settings/data/imports', pick: ['enabled', 'days'] },
  { key: 'derive-rules', get: '/settings/derive-rules', put: '/settings/derive-rules', route: '/admin/settings/registers/derive', pick: ['rules'] },
  { key: 'contractor-rules', get: '/settings/contractor-rules', put: '/settings/contractor-rules', route: '/admin/settings/registers/contractors', pick: ['safety_cert_lead_days', 'recipient_roles', 'cw_delivery_scopes', 'internal_team_types', 'closed_order_statuses'] },
  { key: 'company-document-types', get: '/settings/company-document-types', put: '/settings/company-document-types', route: '/admin/settings/registers/contractors', pick: ['types'] },
  { key: 'company-onboarding-items', get: '/settings/company-onboarding-items', put: '/settings/company-onboarding-items', route: '/admin/settings/registers/contractors', pick: ['items'] },
  { key: 'contractor-performance', get: '/settings/contractor-performance', put: '/settings/contractor-performance', route: '/admin/settings/registers/contractors', pick: ['thresholds'] },
  { key: 'gecol-order-warnings', get: '/settings/gecol-order-warnings', put: '/settings/gecol-order-warnings', route: '/admin/settings/registers/gecol', pick: ['enabled', 'chains', 'billing_after'] },
  { key: 'idle-task-alert', get: '/settings/idle-task-alert', put: '/settings/idle-task-alert', route: '/admin/settings/workflow/idle', pick: ['enabled', 'working_days'] },
  { key: 'kanban-wip', get: '/settings/kanban-wip', put: '/settings/kanban-wip', route: '/admin/settings/workflow/board', pick: ['limits'] },
  { key: 'daily-plan', get: '/settings/daily-plan', put: '/settings/daily-plan', route: '/admin/settings/screens/daily-plan', pick: ['columns', 'default_region_scope', 'auto_lock_time', 'reminder_hour'] },
  { key: 'ui-features', get: '/settings/ui-features', put: '/settings/ui-features', route: '/admin/settings/screens/interface', pick: ['sections'] },
  { key: 'goals', get: '/settings/goals', put: '/settings/goals', route: '/admin/settings/screens/goals', pick: ['goals'] },
  { key: 'partial-credit', get: '/settings/partial-credit', put: '/settings/partial-credit', route: '/admin/settings/screens/dashboard', pick: ['enabled'] },
  { key: 'login-page', get: '/settings/login-page', put: '/settings/login-page', route: '/admin/settings/screens/login', pick: ['announcement_en', 'announcement_ar', 'announcement_kind', 'animation', 'default_locale', 'support_links', 'show_remember', 'show_language_switch', 'show_theme_switch', 'show_help', 'welcome_title_en', 'welcome_title_ar', 'welcome_subtitle_en', 'welcome_subtitle_ar', 'layout', 'panel_side', 'panel_title_en', 'panel_title_ar', 'panel_text_en', 'panel_text_ar', 'panel_bullets_en', 'panel_bullets_ar', 'bg_mode', 'bg_transition', 'bg_interval_s', 'overlay_color', 'overlay_opacity', 'frozen', 'frozen_until', 'frozen_contact_url'] },
  { key: 'training-mode', get: '/settings/training-mode', put: '/settings/training-mode', route: '/admin/settings/data/training', pick: ['on', 'text_en', 'text_ar'] },
  { key: 'data-quality', get: '/settings/data-quality', put: '/settings/data-quality', route: '/admin/settings/data/quality', pick: ['enabled', 'checks', 'required_site_fields', 'max_rows'] },
  { key: 'documents-qc', get: '/settings/documents-qc', put: '/settings/documents-qc', route: '/admin/settings/documents/types', pick: ['new_version_inherit', 'exif_tolerance_hours'] },
  { key: 'calendar-confirmation', get: '/settings/calendar-confirmation', put: '/settings/calendar-confirmation', route: '/admin/settings/sla/calendar', pick: ['confirmed'] },
  { key: 'comment-threads', get: '/settings/comment-threads', put: '/settings/comment-threads', route: '/admin/settings/alerts/threads', pick: ['enabled', 'notify_parent_author'] },
  { key: 'dashboard', get: '/settings/dashboard', put: '/settings/dashboard', route: '/admin/settings/screens/dashboard', pick: ['stale_idle_days', 'tabs', 'targets', 'thresholds'] },
  { key: 'dashboard-target-policy', get: '/settings/dashboard-target-policy', put: '/settings/dashboard-target-policy', route: '/admin/settings/screens/dashboard', pick: ['manual_override'] },
  { key: 'dashboard-curve-source', get: '/settings/dashboard/curve-source', put: '/settings/dashboard/curve-source', route: '/admin/settings/screens/dashboard', pick: ['source'] },
  { key: 'dashboard-custom-widgets', get: '/settings/dashboard/custom-widgets', put: '/settings/dashboard/custom-widgets', route: '/admin/settings/screens/dashboard', pick: ['items'] },
  { key: 'dashboard-forecast-method', get: '/settings/dashboard/forecast-method', put: '/settings/dashboard/forecast-method', route: '/admin/settings/screens/dashboard', pick: ['method'] },
  { key: 'dashboard-forecast-window', get: '/settings/dashboard/forecast-window', put: '/settings/dashboard/forecast-window', route: '/admin/settings/screens/dashboard', pick: ['weeks'] },
  { key: 'dashboard-health-bands', get: '/settings/dashboard/health-bands', put: '/settings/dashboard/health-bands', route: '/admin/settings/screens/dashboard', pick: ['amber', 'green'] },
  { key: 'dashboard-progress-rag', get: '/settings/dashboard/progress-rag', put: '/settings/dashboard/progress-rag', route: '/admin/settings/screens/dashboard', pick: ['items'] },
  { key: 'dashboard-snapshot-schedule', get: '/settings/dashboard/snapshot-schedule', put: '/settings/dashboard/snapshot-schedule', route: '/admin/settings/screens/dashboard', pick: ['weekday'] },
  { key: 'dashboard-tab-activities', get: '/settings/dashboard/tab-activities', put: '/settings/dashboard/tab-activities', route: '/admin/settings/screens/dashboard', pick: ['cw', 'te'] },
  { key: 'finance-budgets', get: '/settings/finance-budgets', put: '/settings/finance-budgets', route: '/admin/settings/screens/finance-hub', pick: ['budgets'] },
  { key: 'imports-match', get: '/settings/imports/match', put: '/settings/imports/match', route: '/admin/settings/data/mapping', pick: ['auto', 'gap', 'review'] },
  { key: 'library-archive', get: '/settings/library-archive', put: '/settings/library-archive', route: '/admin/settings/documents/archive', pick: ['default_columns', 'hidden', 'order', 'zip_limit'] },
  { key: 'link-fills', get: '/settings/link-fills', put: '/settings/link-fills', route: '/admin/settings/workflow/columns', pick: ['rows'] },
  { key: 'nav-layout', get: '/settings/nav-layout', put: '/settings/nav-layout', route: '/admin/settings/screens/interface', pick: ['layout'] },
  { key: 'party-type-map', get: '/settings/party-type-map', put: '/settings/party-type-map', route: '/admin/settings/data/mapping', pick: ['map'] },
  { key: 'pm-schedules', get: '/settings/pm-schedules', put: '/settings/pm-schedules', route: '/admin/settings/screens/pm-schedules', pick: ['schedules'] },
  { key: 'scope-flags', get: '/settings/scope-flags', put: '/settings/scope-flags', route: '/admin/settings/sla/scope-flags', pick: ['flags'] },
  { key: 'table-display', get: '/settings/table-display', put: '/settings/table-display', route: '/admin/settings/screens/tables', pick: ['defaults'] },
  { key: 'task-source-rules', get: '/settings/task-source-rules', put: '/settings/task-source-rules', route: '/admin/settings/workflow/sequence', pick: ['rows'] },
  { key: 'team-scope-match', get: '/settings/team-scope-match', put: '/settings/team-scope-match', route: '/admin/settings/registers/team-scope', pick: ['catalogue', 'scopes', 'specializations'] },
  { key: 'warranty-default-months', get: '/settings/warranty-default-months', put: '/settings/warranty-default-months', route: '/admin/settings/registers/contractors', pick: ['rows'] },
];

declare const __CONTRACT_VERSION__: string | undefined;
/** The system (contract) version this build was made from; stamped into every exported file. */
export const SYSTEM_VERSION: string = typeof __CONTRACT_VERSION__ === 'undefined' ? 'unknown' : __CONTRACT_VERSION__;

export const BUNDLE_FORMAT = 'gsdn-settings-bundle';

export interface BundleFile {
  format: typeof BUNDLE_FORMAT;
  bundle_version: 1;
  exported_at: string;
  /** The contract version of the system that wrote the file. */
  system_version: string;
  settings: Record<string, Record<string, unknown>>;
}

/** The value of one setting for the bundle: only the picked keys of a GET document. */
export function pickValue(entry: BundleEntry, doc: unknown): Record<string, unknown> {
  const src = (doc ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of entry.pick) if (k in src) out[k] = src[k];
  return out;
}

/** The bundle file of a set of fetched documents, keyed by the bundle key. */
export function buildBundle(values: Record<string, Record<string, unknown>>, now = new Date()): BundleFile {
  return { format: BUNDLE_FORMAT, bundle_version: 1, exported_at: now.toISOString(), system_version: SYSTEM_VERSION, settings: values };
}

export type ParsedBundle = { ok: true; file: BundleFile; unknownKeys: string[] } | { ok: false; error: 'not_json' | 'not_bundle' };

/** Parses a bundle file text. Unknown setting keys are reported and ignored, never applied. */
export function parseBundle(text: string): ParsedBundle {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'not_json' };
  }
  const o = raw as Partial<BundleFile> | null;
  if (!o || typeof o !== 'object' || o.format !== BUNDLE_FORMAT || typeof o.settings !== 'object' || o.settings === null || Array.isArray(o.settings)) {
    return { ok: false, error: 'not_bundle' };
  }
  const known = new Set(BUNDLE_ENTRIES.map((e) => e.key));
  const settings: Record<string, Record<string, unknown>> = {};
  const unknownKeys: string[] = [];
  for (const [k, v] of Object.entries(o.settings as Record<string, unknown>)) {
    if (!known.has(k)) { unknownKeys.push(k); continue; }
    if (v && typeof v === 'object' && !Array.isArray(v)) settings[k] = v as Record<string, unknown>;
  }
  return { ok: true, file: { format: BUNDLE_FORMAT, bundle_version: 1, exported_at: typeof o.exported_at === 'string' ? o.exported_at : '', system_version: typeof o.system_version === 'string' ? o.system_version : '', settings }, unknownKeys };
}

export interface DiffRow {
  /** `<bundle key>.<value key>`, e.g. `training-mode.on`. */
  path: string;
  before: unknown;
  after: unknown;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The changed value keys between the current value and the file value of one setting, top level of the picked keys. */
export function diffValues(key: string, before: Record<string, unknown>, after: Record<string, unknown>): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const k of Object.keys(after)) {
    if (!same(before[k], after[k])) rows.push({ path: `${key}.${k}`, before: before[k], after: after[k] });
  }
  return rows;
}
