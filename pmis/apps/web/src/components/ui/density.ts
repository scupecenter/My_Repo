/** Adapted Primer foundation (lane 1): presentation density only.
 * Comfortable is the default; compact is an optional presentation choice.
 * This never rewrites a stored preference: the existing table density
 * ('comfortable' | 'normal' | 'compact', Settings > Display) and the existing
 * appearance density (html[data-ui-density]) keep their values and meaning.
 * 'normal' tables simply present at the comfortable foundation spacing. */
export type UiDensity = 'comfortable' | 'compact';
export const DEFAULT_UI_DENSITY: UiDensity = 'comfortable';
export const UI_DENSITIES: readonly UiDensity[] = ['comfortable', 'compact'];
export const isUiDensity = (d: unknown): d is UiDensity => d === 'comfortable' || d === 'compact';
export const resolveUiDensity = (d: unknown, fallback: UiDensity = DEFAULT_UI_DENSITY): UiDensity => (isUiDensity(d) ? d : fallback);
/** Map an existing stored table-density value to foundation spacing, without changing the stored value. */
export const uiDensityFromTableDensity = (d: unknown): UiDensity => (d === 'compact' ? 'compact' : 'comfortable');
export const densityAttrs = (d: UiDensity = DEFAULT_UI_DENSITY) => ({ 'data-density': d }) as const;
