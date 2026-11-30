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
export const tabHasChanged = (changed: Set<string>, tab: string): boolean => [...changed].some((id) => id.startsWith(`${tab}/`));

/**
 * Setting keys (the audit entity id) per section, for sections whose setting is not part of the interface features. A section is "changed" when one of its
 * keys is listed by GET /settings/defaults with changed = true. A key is added here with its section; a section with no key listed shows no dot (the Security tab is
 * left out on purpose: the redesign does not touch it).
 */
export const SECTION_KEYS: Record<string, readonly string[]> = {
  'screens/dashboard': ['dashboard.settings', 'dashboard.health_bands', 'dashboard.snapshot_weekday', 'dashboard.forecast_window_weeks', 'dashboard.progress_rag', 'dashboard.forecast_method', 'dashboard.custom_widgets', 'dashboard.exclude_overrides'],
  'screens/goals': ['dashboard.goals'],
  'alerts/policy': ['pmis.notification_policy'],
  'alerts/mail': ['mail.notification_kinds', 'mail.retention_days', 'mail.retry_minutes', 'mail.cap_per_recipient_per_hour'],
  'data/export': ['pmis.export_schedules'],
  'data/imports': ['imports.master_order_status_derived'],
  'registers/gecol': ['gecol.order_warnings'],
  'documents/archive': ['library.archive'],
  'documents/forms': ['library.forms'],
  'sla/calendar': ['calc.timezone', 'calendar.official_confirmed'],
  'sla/rules': ['pmis.sla_escalation'],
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
