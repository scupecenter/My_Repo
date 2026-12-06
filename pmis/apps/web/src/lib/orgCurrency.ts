/** The organisation currency (setting org.currency, contract 0.15.2779). The shell sets it once the signed-in user's settings load; until then, and when the value is unusable, the default applies. */
export const ORG_CURRENCY_DEFAULT = 'LYD';
export type SymbolPosition = 'locale' | 'before' | 'after';
let code = ORG_CURRENCY_DEFAULT;
let position: SymbolPosition = 'locale';

export const getOrgCurrency = (): { code: string; symbol_position: SymbolPosition } => ({ code, symbol_position: position });

export function setOrgCurrency(c: string | null | undefined, p: string | null | undefined): void {
  code = c && /^[A-Z]{3}$/.test(c) ? c : ORG_CURRENCY_DEFAULT;
  position = p === 'before' || p === 'after' ? p : 'locale';
}
