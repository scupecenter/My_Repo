import i18n from 'i18next';

/**
 * One place for how numbers and dates are written (N-012, N-060). The policy comes from the ui.features section `format`
 * (Settings > Screens > Interface): digits latn (Latin digits, default) or native, date style medium (default) or short.
 * Screens call these helpers instead of `toLocaleString` so a change in Settings reaches every screen.
 */
export type FormatPolicy = { digits: 'latn' | 'native'; date_style: 'medium' | 'short' };

let policy: FormatPolicy = { digits: 'latn', date_style: 'medium' };

export const setFormatPolicy = (p: Partial<FormatPolicy> | undefined): void => { policy = { digits: p?.digits ?? 'latn', date_style: p?.date_style ?? 'medium' }; };
/** The language of the screen, for code outside a component. */
export const uiLang = (): string => i18n.language || 'en';
export const getFormatPolicy = (): FormatPolicy => policy;

/** The locale for a screen language: Arabic with Latin or native digits by the policy, English for the rest. */
export function localeOf(lang: string | undefined, kind: 'date' | 'number' = 'date'): string {
  const l = lang || uiLang();
  if (l.startsWith('ar')) return policy.digits === 'native' ? 'ar-LY-u-nu-arab' : 'ar-LY-u-nu-latn';
  return kind === 'number' ? 'en-US' : 'en-GB';
}

export function fmtNumber(n: number | null | undefined, lang: string, opts?: Intl.NumberFormatOptions): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '';
  return new Intl.NumberFormat(localeOf(lang, 'number'), opts).format(n);
}

/** A date or date-time (ISO text or Date) in the project time zone. `time` adds the hour and minute. */
export function fmtWhen(v: string | Date | null | undefined, lang: string, opts: { time?: boolean; timeZone?: string } = {}): string {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(localeOf(lang), { dateStyle: policy.date_style, ...(opts.time ? { timeStyle: 'short' as const } : {}), timeZone: opts.timeZone ?? 'Africa/Tripoli' }).format(d);
}
