/**
 * Settings deep review item 22 (migration 3914, setting display.numbers): the one organization number format shared by the dashboard
 * and the tables. `Shell` feeds the saved setting through `setOrgFormat`; until the answer arrives the defaults apply, which are the
 * behavior the screens had before (grouping on, each screen's own digits, the dash for a missing figure). The dashboard keeps its own
 * section of ui.features as the more specific choice (lib/dashFormat); money keeps its own formatters.
 */
export interface OrgNumberFormat { grouping: boolean; arabicDigits: boolean; na: string }

let cfg: OrgNumberFormat = { grouping: true, arabicDigits: false, na: '' };

export function setOrgFormat(next: Partial<OrgNumberFormat>): void {
  cfg = { ...cfg, ...next };
}
export const orgFormat = (): OrgNumberFormat => cfg;
export function resetOrgFormat(): void {
  cfg = { grouping: true, arabicDigits: false, na: '' };
}

/**
 * A plain number in the organization format. `arabic_digits` true forces Arabic-Indic digits; false keeps the digits of the passed
 * locale (each screen as before). `locale` overrides the language-derived one (the charts always used Latin digits).
 */
export function fmtOrgNum(n: number, opts: { lang?: string; locale?: string; maxDigits?: number } = {}): string {
  const loc = cfg.arabicDigits ? 'ar-LY-u-nu-arab' : opts.locale ?? opts.lang ?? 'en-US';
  return new Intl.NumberFormat(loc, { maximumFractionDigits: opts.maxDigits ?? 3, useGrouping: cfg.grouping }).format(n);
}

/** The placeholder of a figure that is not available: the organization word, else the dash. */
export const orgNa = (fallback = '–'): string => cfg.na || fallback;
