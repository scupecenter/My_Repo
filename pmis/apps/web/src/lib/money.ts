import { getOrgCurrency } from './orgCurrency';

/** Money on screen (shared currency formatter): the amount in the language of the screen with the mark Intl gives for the currency code (the code in English, د.ل. in Arabic for LYD), never
 * hand-written text and never a bare number. Display only: values are stored and sent unchanged, nothing is converted.
 * The organisation chooses its currencies in Settings > Screens > Currencies (contract 0.15.2775): the base currency is the default, a listed currency can carry its own symbol, decimals and
 * the side of the symbol. Until the list loads, and for a code that is not listed, the format is the one used before (up to 3 decimals, none forced on whole amounts). The locale follows the date
 * convention of time.ts: ar-LY with Latin digits for Arabic, en-US otherwise. */
export interface CurrencyDef { code: string; symbol: string; decimals: number; active: boolean; symbol_after: boolean }
export const CURRENCY_DEFAULTS: { base: string; list: CurrencyDef[] } = {
  base: 'LYD',
  list: [
    { code: 'LYD', symbol: '', decimals: 3, active: true, symbol_after: false },
    { code: 'USD', symbol: '', decimals: 2, active: true, symbol_after: false },
    { code: 'EUR', symbol: '', decimals: 2, active: true, symbol_after: false },
  ],
};

let registry: { base: string; list: CurrencyDef[] } = { base: 'LYD', list: [] };

/** Called by the signed-in shell once the list loads. A bad value keeps the previous registry. */
export function setCurrencies(c: { base?: string; list?: CurrencyDef[] } | null | undefined): void {
  if (!c || typeof c.base !== 'string' || !Array.isArray(c.list)) { registry = { base: 'LYD', list: [] }; return; }
  registry = { base: c.base, list: c.list };
}

/** The base currency is the organisation currency (setting org.currency, contract 0.15.2779), chosen on the same Currencies screen as the list. */
export const baseCurrency = (): string => getOrgCurrency().code;
export const currencyList = (): CurrencyDef[] => (registry.list.length ? registry.list : CURRENCY_DEFAULTS.list);

export function fmtMoney(n: number, lang: string, currency?: string, opts: { grouping?: boolean; arabicDigits?: boolean } = {}): string {
  const org = getOrgCurrency();
  const code = currency ?? org.code;
  const def = registry.list.find((c) => c.code === code);
  const locale = opts.arabicDigits ? 'ar-LY-u-nu-arab' : lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-US';
  const grouping = opts.grouping ?? true;
  // the organisation setting decides where the mark sits for the base currency ('locale' leaves it to the currency's own row and the language); a column with its own code keeps its row
  const forced = code === org.code && org.symbol_position !== 'locale' ? org.symbol_position : null;
  if (def?.symbol) {
    const num = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: def.decimals, useGrouping: grouping }).format(n);
    const after = forced ? forced === 'after' : def.symbol_after;
    return after ? `${num} ${def.symbol}` : `${def.symbol} ${num}`;
  }
  const nf = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: code,
    minimumFractionDigits: 0,
    maximumFractionDigits: def ? def.decimals : 3,
    useGrouping: grouping,
  });
  if (!forced) return nf.format(n);
  const parts = nf.formatToParts(n);
  const mark = parts.filter((p) => p.type === 'currency').map((p) => p.value).join('');
  const body = parts.filter((p) => p.type !== 'currency').map((p) => p.value).join('').trim();
  return forced === 'before' ? `${mark} ${body}` : `${body} ${mark}`;
}
