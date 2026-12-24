import { z } from 'zod';
import { UI_PREF_OPTIONS } from './ui-pref-options';

type UiPrefKey = keyof typeof UI_PREF_OPTIONS;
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
  show_confirmations: z.enum(UI_PREF_OPTIONS.show_confirmations).optional(),
  confirm_countdown: z.enum(UI_PREF_OPTIONS.confirm_countdown).optional(),
  settings_default_page: z.enum(UI_PREF_OPTIONS.settings_default_page).optional(),
  settings_show_goals: z.enum(UI_PREF_OPTIONS.settings_show_goals).optional(),
  settings_show_changed_by_others: z.enum(UI_PREF_OPTIONS.settings_show_changed_by_others).optional(),
  settings_show_changed_dots: z.enum(UI_PREF_OPTIONS.settings_show_changed_dots).optional(),
  settings_show_defaults: z.enum(UI_PREF_OPTIONS.settings_show_defaults).optional(),
  settings_search_shortcut: z.enum(UI_PREF_OPTIONS.settings_search_shortcut).optional(),
}).strict();

/**
 * 0242 (proposal item 4): the personal sidebar, the key `sidebar` of ui_prefs. `hidden` the screens the menu does not show,
 * `order` their order inside their heading (a screen the list does not name keeps the organization order, after the named ones),
 * `badge_style` how the count badges draw (full = the number, dot = a dot, none = no badge), `pins` the pinned shortcuts on top
 * (at most 20). A menu key is a short lowercase id; the web knows the real list and ignores a key it does not have.
 */
const UI_NAV_BADGE_STYLES = ['full', 'dot', 'none'] as const;
const UI_NAV_MODES = ['pinned', 'autohide'] as const;
const NAV_KEY = /^[a-z0-9_.]{1,60}$/;
const navKeyList = (max: number) => z.array(z.string().regex(NAV_KEY)).max(max);
const uiNavSchema = z.object({
  hidden: navKeyList(200).optional(),
  order: navKeyList(200).optional(),
  badge_style: z.enum(UI_NAV_BADGE_STYLES).optional(),
  pins: navKeyList(20).optional(),
  /** 0527: pinned (the menu stays open, default) or autohide (a rail that opens on hover, focus or the shortcut). */
  mode: z.enum(UI_NAV_MODES).optional(),
  /** 0995 (N6 part 2): a screen the person shows under another heading (menu key to heading id; at most 200). */
  moves: z.record(z.string().regex(NAV_KEY), z.string().regex(/^[a-z0-9_.-]{1,60}$/)).refine((m) => Object.keys(m).length <= 200).optional(),
  /** 0995: the person's order of the main headings (at most 100). */
  heading_order: z.array(z.string().regex(/^[a-z0-9_.-]{1,60}$/)).max(100).optional(),
}).strict();

/** 8072: the personal connect preferences (the presence visibility override), never an organization default. Mirrors ui_connect_check().
 * 8074: preview_images (the reader's image switch) and dismissed_previews (the reader's per-card dismissals) join it. */
const connectUiPrefsSchema = z.object({
  presence_visibility: z.enum(['everyone', 'organization', 'nobody']).optional(),
  preview_images: z.boolean().optional(),
  dismissed_previews: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(200).optional(),
}).strict();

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

/** PATCH /me/profile ui_prefs: the appearance dimensions plus the personal sidebar and connect preferences (never organization defaults). */
export const profileUiPrefsSchema = uiPrefsSchema.extend({ sidebar: uiNavSchema.optional(), connect: connectUiPrefsSchema.optional(), settings_sidebar: settingsSidebarSchema.optional() }).strict();
export type ProfileUiPrefs = z.infer<typeof profileUiPrefsSchema>;
