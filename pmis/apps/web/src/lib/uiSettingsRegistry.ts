/**
 * The one registry of interface settings (TEST2-25). Every switchable interface
 * choice is declared here once — its key, where it is stored, its default, its
 * allowed values and the settings screen that owns it — and the feature code
 * reads the declaration instead of re-declaring it: lib/uiExtras derives the
 * device extras from this list, components/ui/density derives the density
 * grades, and lib/appearance is checked against it in the registry test.
 * Accessibility basics are declared `locked`: they are listed so nobody
 * re-adds them as a switch, and they can never be turned off.
 */
export type UiSettingScope = 'server' | 'device' | 'locked';

export interface UiSettingDef {
  /** Stable key, unique across the registry. */
  key: string;
  scope: UiSettingScope;
  /** Where the value lives: a settings key, a device storage key, or 'always-on'. */
  storage: string;
  /** The settings screen that owns the choice (route or menu path). */
  owner: string;
  /** Allowed values for a choice; absent for a boolean switch. */
  options?: readonly string[];
  /** Default value (boolean for switches, one of `options` for choices). */
  defaultValue: boolean | string;
}

/** The three real density grades (TEST2-24): comfortable 48px, normal 40px, compact 32px rows. */
export const DENSITY_GRADES = ['comfortable', 'normal', 'compact'] as const;
export type DensityGrade = (typeof DENSITY_GRADES)[number];

/** Appearance density (server) spells the middle grade `standard`; it is the same grade as `normal`. */
export const APPEARANCE_DENSITY_TO_GRADE: Record<string, DensityGrade> = {
  comfortable: 'comfortable',
  standard: 'normal',
  compact: 'compact',
};

const extra = (key: string, defaultValue: boolean): UiSettingDef => ({
  key: `extra.${key}`,
  scope: 'device',
  storage: `sham.extra.${key}`,
  owner: 'Settings > Screens > Interface > On this device',
  defaultValue,
});

export const UI_SETTINGS_REGISTRY: readonly UiSettingDef[] = [
  // Design identity and theme (server, per user with an organization default).
  { key: 'ui.brand', scope: 'server', storage: 'users.ui_brand / ui.identity', owner: 'Settings > Identity & themes', options: ['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon'], defaultValue: 'current' },
  { key: 'ui.theme', scope: 'server', storage: 'users.theme', owner: 'Settings > Identity & themes', options: ['light', 'dark'], defaultValue: 'light' },
  // Appearance dimensions (server; options owned by packages/contracts UI_PREF_OPTIONS, checked in the test).
  { key: 'appearance.density', scope: 'server', storage: 'user.appearance.density', owner: 'My profile > Appearance', options: ['comfortable', 'standard', 'compact'], defaultValue: 'standard' },
  { key: 'appearance.font_scale', scope: 'server', storage: 'user.appearance.font_scale', owner: 'My profile > Appearance', options: ['small', 'standard', 'large'], defaultValue: 'standard' },
  { key: 'appearance.radius', scope: 'server', storage: 'user.appearance.radius', owner: 'My profile > Appearance', options: ['sharp', 'standard', 'rounded'], defaultValue: 'standard' },
  { key: 'appearance.motion', scope: 'server', storage: 'user.appearance.motion', owner: 'My profile > Appearance', options: ['full', 'reduced'], defaultValue: 'full' },
  { key: 'appearance.icon_style', scope: 'server', storage: 'user.appearance.icon_style', owner: 'My profile > Appearance', options: ['light', 'regular', 'bold'], defaultValue: 'regular' },
  { key: 'appearance.menu_style', scope: 'server', storage: 'user.appearance.menu_style', owner: 'My profile > Appearance', options: ['default', 'rail', 'autohide'], defaultValue: 'default' },
  { key: 'appearance.accent', scope: 'server', storage: 'user.appearance.accent', owner: 'My profile > Appearance', options: ['default', 'teal', 'blue', 'violet', 'green', 'orange', 'red', 'amber'], defaultValue: 'default' },
  { key: 'appearance.contrast', scope: 'server', storage: 'user.appearance.contrast', owner: 'My profile > Appearance', options: ['standard', 'high'], defaultValue: 'standard' },
  { key: 'appearance.inbox_panel', scope: 'server', storage: 'user.appearance.inbox_panel', owner: 'My profile > Appearance', options: ['overlay', 'floating', 'docked'], defaultValue: 'overlay' },
  { key: 'appearance.inbox_anchor', scope: 'server', storage: 'user.appearance.inbox_anchor', owner: 'My profile > Appearance', options: ['end-top', 'end-bottom', 'start-top', 'start-bottom'], defaultValue: 'end-top' },
  { key: 'appearance.more_menu', scope: 'server', storage: 'user.appearance.more_menu', owner: 'My profile > Appearance', options: ['list', 'grid'], defaultValue: 'list' },
  { key: 'appearance.settings_mode', scope: 'server', storage: 'user.appearance.settings_mode', owner: 'Settings', options: ['basic', 'advanced'], defaultValue: 'advanced' },
  { key: 'appearance.show_confirmations', scope: 'server', storage: 'user.appearance.show_confirmations', owner: 'My profile > Appearance', options: ['on', 'off'], defaultValue: 'on' },
  { key: 'appearance.confirm_countdown', scope: 'server', storage: 'user.appearance.confirm_countdown', owner: 'My profile > Appearance', options: ['0', '3', '5', '8', '10', '15', '30'], defaultValue: '0' },
  // Density: one grade vocabulary everywhere (table, dashboard, Carbon foundation).
  { key: 'table.density', scope: 'server', storage: 'Settings > Display default + per-screen table prefs', owner: 'Settings > Display', options: DENSITY_GRADES, defaultValue: 'comfortable' },
  { key: 'dashboard.density', scope: 'device', storage: 'dash.prefs.density', owner: 'Dashboard > View', options: DENSITY_GRADES, defaultValue: 'comfortable' },
  // Device display extras (Settings > Screens > Interface > On this device).
  extra('carbon_foundation', true),
  extra('copy_link', true),
  extra('peek_keys', true),
  extra('filter_folders', true),
  extra('table_options', true),
  extra('chart_png', true),
  extra('chart_polish', false),
  extra('view_chips', false),
  extra('cell_history', false),
  extra('totals_row', true),
  // Accessibility basics: never switchable, listed so they cannot return as extras.
  { key: 'a11y.skip_link', scope: 'locked', storage: 'always-on', owner: 'Accessibility baseline', defaultValue: true },
  { key: 'a11y.route_announcer', scope: 'locked', storage: 'always-on', owner: 'Accessibility baseline', defaultValue: true },
];

export const uiSetting = (key: string): UiSettingDef | undefined => UI_SETTINGS_REGISTRY.find((d) => d.key === key);

/** The switchable device extras, in registry order (the Settings card renders exactly these). */
export const UI_EXTRA_DEFS: readonly UiSettingDef[] = UI_SETTINGS_REGISTRY.filter((d) => d.key.startsWith('extra.'));
export const uiExtraKey = (d: UiSettingDef): string => d.key.slice('extra.'.length);
export const isLockedUiSetting = (key: string): boolean => uiSetting(key)?.scope === 'locked';
