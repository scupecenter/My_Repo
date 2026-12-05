/**
 * E2: the one value formatter. Every screen formats a moment or a number through these functions, so the rule lives in one place.
 * The locale tag and the options are the caller's (each screen keeps the digits and time zone it already showed); the functions add no rule of their own.
 */
type Loc = string | string[] | undefined;

/** A moment as date and time (toLocaleString of the value). */
export const fmtMoment = (v: string | number | Date, locale?: Loc, options?: Intl.DateTimeFormatOptions): string => new Date(v).toLocaleString(locale, options);

/** A moment as a date only. */
export const fmtMomentDate = (v: string | number | Date, locale?: Loc, options?: Intl.DateTimeFormatOptions): string => new Date(v).toLocaleDateString(locale, options);

/** A moment as a time only. */
export const fmtMomentTime = (v: string | number | Date, locale?: Loc, options?: Intl.DateTimeFormatOptions): string => new Date(v).toLocaleTimeString(locale, options);

/** A number (toLocaleString of the value). */
export const fmtNum = (n: number, locale?: Loc, options?: Intl.NumberFormatOptions): string => n.toLocaleString(locale, options);

/** A percentage of 0..100 with up to `max` decimals. */
export const fmtPercent = (n: number, locale?: Loc, max = 1): string => `${n.toLocaleString(locale, { maximumFractionDigits: max })}%`;

/** An amount of money in a currency code. */
export const fmtCurrency = (n: number, currency: string, locale?: Loc): string => n.toLocaleString(locale, { style: 'currency', currency });
