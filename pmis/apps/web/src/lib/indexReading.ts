/**
 * SPI and CPI are never shown as a bare number: a short plain label and a one-line explanation go with the value (Ahmed, 2026-11-29). The label comes from the value
 * and the band edges; the wording is the i18n text, or the text typed in Settings (`overrides`, key `kind.band` or `kind.explain`) when one is set.
 *   SPI = progress / planned (Project Status, same items and weights): above the upper edge = ahead of plan, below the lower edge = behind plan.
 *   CPI = earned value / actual cost (Finance hub budget lines): above the upper edge = under budget, below the lower edge = over budget.
 */
export type IndexKind = "spi" | "cpi";
export type IndexBand = "ahead" | "on" | "behind";
export const INDEX_EDGES = { lower: 0.95, upper: 1.05 } as const;

export function indexBand(value: number | null | undefined, edges: { lower: number; upper: number } = INDEX_EDGES): IndexBand | null {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return null;
  const v = Number(value);
  if (v > edges.upper) return "ahead";
  if (v < edges.lower) return "behind";
  return "on";
}

export type IndexTexts = Record<string, string> | undefined;

/** The label of a band (`dash.index.<kind>.<band>`), the typed text first. */
export function indexLabel(kind: IndexKind, band: IndexBand, t: (k: string) => string, overrides?: IndexTexts): string {
  return overrides?.[`${kind}.${band}`]?.trim() || t(`dash.index.${kind}.${band}`);
}

/** The one-line explanation of what the number means. */
export function indexExplain(kind: IndexKind, t: (k: string) => string, overrides?: IndexTexts): string {
  return overrides?.[`${kind}.explain`]?.trim() || t(`dash.index.${kind}.explain`);
}
