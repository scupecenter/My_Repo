import { APPEARANCE_DENSITY_TO_GRADE, DENSITY_GRADES, type DensityGrade } from '@/lib/uiSettingsRegistry';

/** Carbon foundation density (TEST2-24): three real grades, one vocabulary.
 * Comfortable (48px rows) is the default, normal is 40px and compact is 32px.
 * The stored table density, the dashboard density and this foundation density
 * all speak comfortable | normal | compact (the appearance profile spells the
 * middle grade `standard`); no stored value is folded into another grade. */
export type UiDensity = DensityGrade;
export { DENSITY_GRADES };
export const DEFAULT_UI_DENSITY: UiDensity = 'comfortable';
const isUiDensity = (d: unknown): d is UiDensity => typeof d === 'string' && (DENSITY_GRADES as readonly string[]).includes(d);
export const resolveUiDensity = (d: unknown, fallback: UiDensity = DEFAULT_UI_DENSITY): UiDensity => (isUiDensity(d) ? d : fallback);
/** A stored table-density value is already a foundation grade; it passes through unchanged. */
export const uiDensityFromTableDensity = (d: unknown): UiDensity => resolveUiDensity(d);
/** The appearance profile density (`standard` is the middle grade) as a foundation grade. */
export const uiDensityFromAppearance = (d: unknown): UiDensity =>
  (typeof d === 'string' && APPEARANCE_DENSITY_TO_GRADE[d]) || DEFAULT_UI_DENSITY;
/** Carbon DataTable row heights and control heights for each grade (px). */
export const CARBON_ROW_HEIGHTS: Record<UiDensity, number> = { comfortable: 48, normal: 40, compact: 32 };
export const CARBON_CONTROL_HEIGHTS: Record<UiDensity, number> = { comfortable: 40, normal: 36, compact: 32 };
