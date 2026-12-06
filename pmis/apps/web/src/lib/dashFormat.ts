/** DB-P12 (migration 1071): the one number format of the dashboard. Every figure goes through `fmtNum` / `fmtPct`; the choice is the ui.features section dash_number_format. */
export interface DashFormat { grouping: boolean; arabicDigits: boolean; /** DB-P13: the text of a figure that is not available (never the same as 0); empty keeps the dash. */ na?: string }
let cfg: DashFormat = { grouping: true, arabicDigits: false };
let nf = build(cfg);
function build(c: DashFormat): Intl.NumberFormat {
  return new Intl.NumberFormat(c.arabicDigits ? 'ar-LY-u-nu-arab' : 'en-US', { maximumFractionDigits: 1, useGrouping: c.grouping });
}
/** Sets the format for the rest of the render (called by the Dashboard from the saved setting). */
export function setDashFormat(next: DashFormat): void {
  if (next.grouping === cfg.grouping && next.arabicDigits === cfg.arabicDigits && (next.na ?? '') === (cfg.na ?? '')) return;
  cfg = next; nf = build(next);
}
export const dashFormat = (): DashFormat => cfg;
export const fmtNum = (n: number): string => nf.format(n);
/** A percentage with `digits` decimals at most, in the same digits as every other figure. */
export const fmtPct = (n: number, digits = 1): string => {
  const r = Number(n.toFixed(digits));
  return `${new Intl.NumberFormat(cfg.arabicDigits ? 'ar-LY-u-nu-arab' : 'en-US', { maximumFractionDigits: digits, useGrouping: cfg.grouping }).format(r)}%`;
};

/** The placeholder of a figure that is not available. A dash until the setting `na_label` supplies a word. */
export const na = (): string => cfg.na || '–';
