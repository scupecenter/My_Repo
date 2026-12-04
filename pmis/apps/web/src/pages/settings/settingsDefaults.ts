import type { UiFeatures } from '@/api/uiFeatures';
import { UI_FEATURES_SEED, useUiFeatures } from '@/api/uiFeatures';
import { useSettingDefaults, type SettingDefault } from '@/api/settingsDefaults';

/**
 * Which sections of Settings hold a value that differs from what the system ships with. Derived only from defaults the system already has (the seed
 * of the interface features); sections whose default lives on the server only are not listed here and show no dot.
 */
const KEYS: Record<string, readonly (keyof UiFeatures)[]> = {
  'screens/dashboard': ['dash_number_format', 'dash_empty_state', 'dash_default_filter'],
  'screens/field-mode': ['field_pwa'],
  'screens/map': ['map'],
  'screens/data-hub': ['data_hub'],
  'screens/finance-hub': ['finance_hub'],
  'screens/interface': ['avatars', 'new_badge', 'inbox', 'panel', 'unsaved_guard', 'my_day', 'polling', 'records', 'charts'],
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function changedSections(f: UiFeatures): Set<string> {
  const out = new Set<string>();
  for (const [id, keys] of Object.entries(KEYS)) if (keys.some((k) => f[k] !== undefined && !same(f[k], UI_FEATURES_SEED[k]))) out.add(id);
  return out;
}
export const tabHasChanged = (changed: Set<string>, tab: string): boolean => [...changed].some((id) => id === tab || id.startsWith(`${tab}/`));

/**
 * Setting keys (the audit entity id) per section, traced from the definer functions that write them (db/sql). A section is "changed" when one of its keys
 * is listed by GET /settings/defaults with changed = true. The Security tab is left out on purpose (the redesign does not touch it). Sections that save to
 * their own table with their own audit entity (Studio, alert rules, link triggers, weight sets, number sequences, the issue-task map, ...), that only read
 * (start checklist, counts, changes, health, coverage, simulate), or that hold a personal choice (records, motion, push) have no shipped default this
 * endpoint can read, so they show no dot; docs/reference/settings-ui-coverage.md lists them with the reason.
 */
export const SECTION_KEYS: Record<string, readonly string[]> = {
  // Screens
  'screens/dashboard': ['dashboard.settings', 'dashboard.health_bands', 'dashboard.snapshot_weekday', 'dashboard.forecast_window_weeks', 'dashboard.progress_rag', 'dashboard.forecast_method', 'dashboard.custom_widgets', 'dashboard.exclude_overrides', 'dashboard.curve_source', 'dashboard.target_policy', 'dashboard.finance_readers'],
  'screens/goals': ['dashboard.goals'],
  'screens/tables': ['table.display', 'nav.layout'],
  'screens/daily-plan': ['daily_plan.settings', 'daily_plan.settings.discipline_view'],
  'screens/pm-schedules': ['pm.schedules'],
  'screens/login': ['ui.login_page'],
  'screens/interface': ['ui.features'],
  // Alerts
  'alerts/policy': ['notifications.policy'],
  'alerts/threads': ['comments.threads'],
  'alerts/mail': ['mail.notification_kinds', 'mail.policy', 'mail.retention_days'],
  'alerts/outbound': ['integrations.outbound_enabled'],
  'alerts/access-requests': ['access_request.texts'],
  // Workflow
  'workflow/freeze': ['workflow.structural_freeze'],
  'workflow/idle': ['tasks.idle_alert'],
  'workflow/board': ['kanban.wip_limits'],
  // SLA
  'sla/calendar': ['calc.timezone', 'calendar.official_confirmed', 'calendar.tentative_reminder_days'],
  // Registers
  'registers/recycle': ['recycle_bin.settings'],
  'registers/contractors': ['contractor_rules', 'contractors.performance', 'external_party_type_map', 'company_document_types', 'company_onboarding_items'],
  'registers/gecol': ['gecol.order_warnings'],
  'registers/derive': ['derive.rules'],
  'registers/team-scope': ['team_scope_match'],
  // Documents
  'documents/forms': ['library.forms'],
  'documents/archive': ['library.archive'],
  'documents/media': ['media.gallery', 'media.geotag'],
  // Data
  'data/imports': ['imports.master_order_status_derived', 'imports.upload_policy', 'imports.match', 'imports.duplicate_rows', 'imports.async_rows', 'templates.change_notice'],
  'data/historical': ['load.historical_waiver'],
  'data/export': ['master_export.schedules', 'export.unattended'],
  'data/structure': ['registers.structure_change'],
  'data/quality': ['data_quality.report'],
  'data/reset': ['data_reset.settings'],
  'data/training': ['ui.training_mode'],
  // A tab without sections carries the dot itself (the Identity screen saves ui.identity).
  identity: ['ui.identity'],
};

/** The sections the server reports as changed from what was shipped. */
export function serverChangedSections(items: readonly SettingDefault[] | undefined): Set<string> {
  const changed = new Set((items ?? []).filter((i) => i.changed).map((i) => i.key));
  return new Set(Object.entries(SECTION_KEYS).filter(([, keys]) => keys.some((k) => changed.has(k))).map(([id]) => id));
}

/** Every section that differs from what was shipped: the interface features against their seed, and the other settings from the server. */
export function useChangedSections(): Set<string> {
  const f = useUiFeatures();
  const d = useSettingDefaults();
  return new Set([...changedSections(f), ...serverChangedSections(d.data)]);
}
