/**
 * The organisation currency (migration 2779, setting org.currency, default LYD with the mark placed by the language). `orgCurrency()` is synchronous and reads a process cache that
 * OrgCurrencyService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, when the database cannot be read, and when the stored
 * code is not three capitals, the default applies. Display only: no amount is converted.
 */
export const ORG_CURRENCY_DEFAULT = 'LYD';
export const SYMBOL_POSITIONS = ['locale', 'before', 'after'] as const;
export type SymbolPosition = (typeof SYMBOL_POSITIONS)[number];

let code: string | undefined;
let position: SymbolPosition | undefined;

export function orgCurrency(): { code: string; symbol_position: SymbolPosition } {
  return { code: code ?? ORG_CURRENCY_DEFAULT, symbol_position: position ?? 'locale' };
}

export const isCurrencyCode = (v: unknown): v is string => typeof v === 'string' && /^[A-Z]{3}$/.test(v);

/** Replaces the cache with the values the database returned; an invalid value is ignored (the default applies). */
export function applyOrgCurrency(c: unknown, p: unknown): void {
  code = isCurrencyCode(c) ? c : undefined;
  position = (SYMBOL_POSITIONS as readonly unknown[]).includes(p) ? (p as SymbolPosition) : undefined;
}

export function resetOrgCurrency(): void {
  code = undefined;
  position = undefined;
}
