import { getOrgZone } from './orgZone';

/**
 * Date, digit and week-start choices (contract 0.15.2774, appearance dimensions `date_style`, `digits`, `week_start`). The organisation sets the default
 * (Settings > Identity) and a person may choose their own (My profile > Appearance). Every dimension at its standard keeps the screen exactly as it was:
 * `medium` is the long-standing "2 Dec 2026, 22:30" style, `auto` digits keep the digits each screen always used, `default` week start keeps the screen's own first day.
 */
export const DATE_STYLES = ['medium', 'numeric', 'iso'] as const;
export const DIGIT_STYLES = ['auto', 'latin', 'arabic'] as const;
export const WEEK_STARTS = ['default', 'sat', 'sun', 'mon'] as const;
export type FormatPrefs = { date_style: (typeof DATE_STYLES)[number]; digits: (typeof DIGIT_STYLES)[number]; week_start: (typeof WEEK_STARTS)[number] };
export const FORMAT_DEFAULTS: FormatPrefs = { date_style: 'medium', digits: 'auto', week_start: 'default' };

let prefs: FormatPrefs = { ...FORMAT_DEFAULTS };

export function setFormatPrefs(p: Partial<Record<keyof FormatPrefs, unknown>>): void {
  const pick = <T extends readonly string[]>(list: T, v: unknown, d: T[number]): T[number] => (typeof v === 'string' && (list as readonly string[]).includes(v) ? v : d);
  prefs = { date_style: pick(DATE_STYLES, p.date_style, 'medium'), digits: pick(DIGIT_STYLES, p.digits, 'auto'), week_start: pick(WEEK_STARTS, p.week_start, 'default') };
}

export const getFormatPrefs = (): FormatPrefs => prefs;

/** The first day of the week (0 = Sunday) the person chose, or `former` (the day the screen always used) when none. */
export function weekStartDay(former: number): number {
  return prefs.week_start === 'sat' ? 6 : prefs.week_start === 'sun' ? 0 : prefs.week_start === 'mon' ? 1 : former;
}

/** The locale for dates and numbers: `base` is what the screen always used (for example 'ar-LY' or 'en-GB'); the digit choice adds its numbering system. */
export function numLocale(base: string): string {
  if (prefs.digits === 'auto') return base;
  const lang = base.split('-u-')[0] ?? base;
  return `${lang}-u-nu-${prefs.digits === 'arabic' ? 'arab' : 'latn'}`;
}

/** The locale of a date: the ISO style reads in en-CA (YYYY-MM-DD) in both languages; the digit choice still applies. */
function dateLocale(lang: string): string {
  const base = prefs.date_style === 'iso' ? 'en-CA' : lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB';
  return prefs.digits === 'auto' ? base : numLocale(base);
}

const DAY = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;

/** The format options of a date (and time) for the chosen style. `medium` is the former dateStyle medium + timeStyle short. */
function styleOptions(withTime: boolean): Intl.DateTimeFormatOptions {
  if (prefs.date_style === 'medium') return withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' };
  return withTime ? { ...DAY, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { ...DAY };
}

/** An instant as a date and time in the organisation time zone, in the chosen style and digits. */
export function formatInstant(d: Date, lang: string): string {
  return new Intl.DateTimeFormat(dateLocale(lang), { ...styleOptions(true), timeZone: getOrgZone() }).format(d);
}

/** An instant as a date in the organisation time zone, in the chosen style and digits. */
export function formatInstantDay(d: Date, lang: string): string {
  return new Intl.DateTimeFormat(dateLocale(lang), { ...styleOptions(false), timeZone: getOrgZone() }).format(d);
}

/** A calendar day (no time zone shift), in the chosen style and digits. */
export function formatDay(d: Date, lang: string): string {
  return new Intl.DateTimeFormat(dateLocale(lang), { ...styleOptions(false), timeZone: 'UTC' }).format(d);
}
