/** Money on screen (owner approval 2026-11-30, shared currency formatter): the amount in the language of the screen with
 * the mark Intl gives for the currency code (د.ل. in Arabic, the LYD code in English), never hand-written text and never a
 * bare number. Display only: values are stored and sent unchanged, nothing is converted, and the fraction digits follow the
 * currency itself (LYD has 3 minor units, ISO 4217) - up to 3 decimals, none forced on whole dinars. The locale follows the
 * date convention of time.ts: ar-LY with Latin digits for Arabic, en-US otherwise. */
export function fmtMoney(n: number, lang: string, currency = 'LYD', opts: { grouping?: boolean; arabicDigits?: boolean } = {}): string {
  return new Intl.NumberFormat(opts.arabicDigits ? 'ar-LY-u-nu-arab' : lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
    useGrouping: opts.grouping ?? true,
  }).format(n);
}
