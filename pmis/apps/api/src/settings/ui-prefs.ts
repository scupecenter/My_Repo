import { z } from 'zod';

/**
 * The appearance dimensions (owner approval 2026-11-27, the improvement proposal items 1-3; migration 0241, contract 0.15.230).
 * The same list lives in the database (ui_pref_options()): keep the two in sync. `accent` `default` = the accent of the design.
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
} as const;

export type UiPrefKey = keyof typeof UI_PREF_OPTIONS;
export type UiPrefs = Partial<{ [K in UiPrefKey]: (typeof UI_PREF_OPTIONS)[K][number] }>;

/** A subset of the dimensions, each with one of its allowed values (PATCH /me/profile ui_prefs, PUT /settings/identity defaults). */
export const uiPrefsSchema = z.object({
  density: z.enum(UI_PREF_OPTIONS.density).optional(),
  font_scale: z.enum(UI_PREF_OPTIONS.font_scale).optional(),
  radius: z.enum(UI_PREF_OPTIONS.radius).optional(),
  motion: z.enum(UI_PREF_OPTIONS.motion).optional(),
  icon_style: z.enum(UI_PREF_OPTIONS.icon_style).optional(),
  menu_style: z.enum(UI_PREF_OPTIONS.menu_style).optional(),
  accent: z.enum(UI_PREF_OPTIONS.accent).optional(),
  contrast: z.enum(UI_PREF_OPTIONS.contrast).optional(),
  inbox_panel: z.enum(UI_PREF_OPTIONS.inbox_panel).optional(),
  inbox_anchor: z.enum(UI_PREF_OPTIONS.inbox_anchor).optional(),
  more_menu: z.enum(UI_PREF_OPTIONS.more_menu).optional(),
  settings_mode: z.enum(UI_PREF_OPTIONS.settings_mode).optional(),
}).strict();

/**
 * 0242 (proposal item 4): the personal sidebar, the key `sidebar` of ui_prefs. `hidden` the screens the menu does not show,
 * `order` their order inside their heading (a screen the list does not name keeps the organization order, after the named ones),
 * `badge_style` how the count badges draw (full = the number, dot = a dot, none = no badge), `pins` the pinned shortcuts on top
 * (at most 20). A menu key is a short lowercase id; the web knows the real list and ignores a key it does not have.
 */
export const UI_NAV_BADGE_STYLES = ['full', 'dot', 'none'] as const;
export const UI_NAV_MODES = ['pinned', 'autohide'] as const;
export type UiNavBadgeStyle = (typeof UI_NAV_BADGE_STYLES)[number];
const NAV_KEY = /^[a-z0-9_.]{1,60}$/;
const navKeyList = (max: number) => z.array(z.string().regex(NAV_KEY)).max(max);
export const uiNavSchema = z.object({
  hidden: navKeyList(200).optional(),
  order: navKeyList(200).optional(),
  badge_style: z.enum(UI_NAV_BADGE_STYLES).optional(),
  pins: navKeyList(20).optional(),
  /** 0527: pinned (the menu stays open, default) or autohide (a rail that opens on hover, focus or the shortcut). */
  mode: z.enum(UI_NAV_MODES).optional(),
}).strict();
export type UiNav = z.infer<typeof uiNavSchema>;

/**
 * C2-9: the settings sidebar, the key `settings_sidebar` of ui_prefs (no new migration: users.ui_prefs).
 * `collapsed` the tab groups the user folded, `read` the sections the user has opened (reading-position
 * tracking), `last_section` the last visited section (`tab/section`), `home` whether Settings opens there
 * (optional home, default `default`), `mobile_collapsed` whether the mobile nav starts as a drawer (default true).
 * Like `sidebar`, this is not an appearance dimension, so a change stays allowed when the admin locks appearance.
 */
const SECTION_KEY = /^[a-z0-9_]+\/[a-z0-9_]+$/;
const GROUP_KEY = /^[a-z0-9_]+(\/[a-z0-9_]+)?$/;
const sectionKeyList = (max: number) => z.array(z.string().regex(SECTION_KEY)).max(max);
export const settingsSidebarSchema = z.object({
  // Groups are tabs (`alerts`), so a collapsed id may be a tab or a tab/section; read ids are always tab/section.
  collapsed: z.array(z.string().regex(GROUP_KEY)).max(50).optional(),
  read: sectionKeyList(500).optional(),
  last_section: z.string().regex(SECTION_KEY).nullable().optional(),
  home: z.enum(['default', 'last_section']).optional(),
  mobile_collapsed: z.boolean().optional(),
}).strict();
export type SettingsSidebarPrefs = z.infer<typeof settingsSidebarSchema>;

/** PATCH /me/profile ui_prefs: the appearance dimensions plus the personal sidebar (never an organization default). */
export const profileUiPrefsSchema = uiPrefsSchema.extend({ sidebar: uiNavSchema.optional(), settings_sidebar: settingsSidebarSchema.optional() }).strict();
export type ProfileUiPrefs = z.infer<typeof profileUiPrefsSchema>;
