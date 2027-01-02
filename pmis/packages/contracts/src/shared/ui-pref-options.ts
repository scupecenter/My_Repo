/**
 * The appearance dimensions (owner approval 2026-11-27, the improvement proposal items 1-3; migration 0241, contract 0.15.230).
 * One owner for API and web (jscpd wave 2). The same list lives in the database (ui_pref_options()): keep the two in sync. `accent` `default` = the accent of the design.
 */
export const UI_PREF_OPTIONS = {
  density: ['comfortable', 'standard', 'compact'],
  font_scale: ['small', 'standard', 'large'],
  radius: ['sharp', 'standard', 'rounded'],
  motion: ['full', 'reduced'],
  icon_style: ['light', 'regular', 'bold'],
  menu_style: ['default', 'rail', 'autohide'],
  accent: ['default', 'teal', 'blue', 'violet', 'green', 'orange', 'red', 'amber'],
  contrast: ['standard', 'high'], // 0347 (item 19): the high-contrast mode
  inbox_panel: ['overlay', 'floating', 'docked'], // 0526: the notification panel as an overlay, a floating window or docked
  more_menu: ['list', 'grid'], // 0581: the More menu of the table screens as a list or an icon grid with search
  settings_mode: ['basic', 'advanced'], // 0842: Settings shows every tab (advanced, today) or hides the rarely used ones (basic)
  inbox_anchor: ['end-top', 'end-bottom', 'start-top', 'start-bottom'], // 0526: the corner of the floating panel
  show_confirmations: ['on', 'off'], // 9641: confirmation dialogs shown (on) or skipped for bulk actions (off)
  confirm_countdown: ['0', '3', '5', '8', '10', '15', '30'], // 9641: seconds the submit button of a destructive confirmation waits (0 = no delay)
  settings_default_page: ['start', 'all', 'last'], // 10182: the Settings page opened first (start page, all sections, last section visited)
  settings_show_goals: ['on', 'off'], // 10182: the goals strip on the Settings start page
  settings_show_changed_by_others: ['on', 'off'], // 10182: the "changed by others" block on the Settings start page
  settings_show_changed_dots: ['on', 'off'], // 10182: the Changed dots in the Settings sidebar, section nav and index
  settings_show_defaults: ['on', 'off'], // 10182: each setting's shipped default shown beside it
  settings_search_shortcut: ['on', 'off'], // 10182: the '/' shortcut focuses the Settings search
  record_open: ['drawer', 'page'], // 202701011605 (K-1): where a register record opens — the side drawer (default) or its own full page
} as const;

export interface SettingsSidebarPrefs {
  collapsed?: string[];
  read?: string[];
  last_section?: string | null;
  home?: 'default' | 'last_section';
  mobile_collapsed?: boolean;
}

const SECTION_KEY = /^[a-z0-9_]+\/[a-z0-9_]+$/;
const GROUP_KEY = /^[a-z0-9_]+(\/[a-z0-9_]+)?$/;
const cleanList = (v: unknown, max: number, key: RegExp): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === 'string' && key.test(x) && !seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out.slice(0, max);
};

/** Keeps only the known keys with allowed values (stored/cached data is already checked; this guards older copies). */
export function sanitizeSettingsSidebar(raw: unknown): SettingsSidebarPrefs {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: SettingsSidebarPrefs = {};
  const collapsed = cleanList(r.collapsed, 50, GROUP_KEY); if (collapsed) out.collapsed = collapsed;
  const read = cleanList(r.read, 500, SECTION_KEY); if (read) out.read = read;
  if (typeof r.last_section === 'string' && SECTION_KEY.test(r.last_section)) out.last_section = r.last_section;
  else if (r.last_section === null) out.last_section = null;
  if (r.home === 'default' || r.home === 'last_section') out.home = r.home;
  if (typeof r.mobile_collapsed === 'boolean') out.mobile_collapsed = r.mobile_collapsed;
  return out;
}
