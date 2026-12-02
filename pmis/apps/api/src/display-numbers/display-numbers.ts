/**
 * Settings deep review item 22 (migration 3914, setting display.numbers): the one organization number format shared by the dashboard
 * and the tables. The defaults are the behavior the screens had before (grouping on, the screen's own digits, the dash for a missing
 * figure). The same defaults are in display_numbers_json() and admin_save_display_numbers() in SQL; a test compares them.
 */
export const DISPLAY_NUMBERS_DEFAULTS = { grouping: true, arabic_digits: false, na_label: '' } as const;

/** The not-available word may be empty (the dash) and at most 20 characters. */
export const NA_LABEL_MAX = 20;
