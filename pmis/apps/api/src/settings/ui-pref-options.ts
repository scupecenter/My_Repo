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
} as const;

