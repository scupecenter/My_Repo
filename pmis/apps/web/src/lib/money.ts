import { getOrgCurrency } from './orgCurrency';

/** Money on screen (shared currency formatter): the amount in the language of the screen with
 * the mark Intl gives for the currency code (د.ل. in Arabic, the currency code in English; the code and the side of the mark come from the organisation currency, Settings > Screens > Finance hub), never hand-written text and never a
 * bare number. Display only: values are stored and sent unchanged, nothing is converted, and the fraction digits follow the
 * currency itself (LYD has 3 minor units, ISO 4217) - up to 3 decimals, none forced on whole dinars. The locale follows the
 * date convention of time.ts: ar-LY with Latin digits for Arabic, en-US otherwise. */
export function fmtMoney(n: number, lang: string, currency?: string, opts: { grouping?: boolean; arabicDigits?: boolean } = {}): string {
  const org = getOrgCurrency();
  const code = currency ?? org.code;
  const nf = new Intl.NumberFormat(opts.arabicDigits ? 'ar-LY-u-nu-arab' : lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-US', {
    style: 'currency',
    currency: code,
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
    useGrouping: opts.grouping ?? true,
  });
  // the organisation setting decides where the mark sits next to the amount (org.currency symbol_position); 'locale' leaves it to the language, a column with its own code keeps the language's way
  if (code !== org.code || org.symbol_position === 'locale') return nf.format(n);
  const parts = nf.formatToParts(n);
  const mark = parts.filter((p) => p.type === 'currency').map((p) => p.value).join('');
  const num = parts.filter((p) => p.type !== 'currency' && p.type !== 'literal').map((p) => p.value).join('') || nf.format(n).replace(mark, '').trim();
  const body = parts.filter((p) => p.type !== 'currency').map((p) => p.value).join('').trim();
  return org.symbol_position === 'before' ? `${mark} ${body || num}` : `${body || num} ${mark}`;
}
