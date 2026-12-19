/** Adapted Carbon foundation (lane 1): presentation density only.
 * Comfortable is the default; compact is an optional presentation choice.
 * This never rewrites a stored preference: the existing table density
 * ('comfortable' | 'normal' | 'compact', Settings > Display) and the existing
 * appearance density (html[data-ui-density]) keep their values and meaning.
 * 'normal' tables simply present at the comfortable foundation spacing. */
export type UiDensity = 'comfortable' | 'compact';
export const DEFAULT_UI_DENSITY: UiDensity = 'comfortable';
const isUiDensity = (d: unknown): d is UiDensity => d === 'comfortable' || d === 'compact';
export const resolveUiDensity = (d: unknown, fallback: UiDensity = DEFAULT_UI_DENSITY): UiDensity => (isUiDensity(d) ? d : fallback);
/** Map an existing stored table-density value to foundation spacing, without changing the stored value. */
export const uiDensityFromTableDensity = (d: unknown): UiDensity => (d === 'compact' ? 'compact' : 'comfortable');
/** Carbon DataTable row heights and control heights for each density (px). */
export const CARBON_ROW_HEIGHTS: Record<UiDensity, number> = { comfortable: 48, compact: 32 };
export const CARBON_CONTROL_HEIGHTS: Record<UiDensity, number> = { comfortable: 40, compact: 32 };
