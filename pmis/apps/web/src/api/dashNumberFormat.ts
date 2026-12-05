import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1071 (migration 1071): DB-P12: one number format on the dashboard (Settings > Screens > Dashboard). */
export interface UiDashNumberFormat { grouping: boolean; arabic_digits: boolean }

/** The look before anything is saved (the seed of migration 1071). */
export const DASH_NUMBER_FORMAT_SEED: UiDashNumberFormat = { grouping: true, arabic_digits: false };

/** The dashboard's own section exactly as saved (undefined when nothing was chosen): item 22 falls back to the organization format only then. */
export function useDashNumberFormatSection(): Partial<UiDashNumberFormat> | undefined {
  return (useUiFeatures() as unknown as { dash_number_format?: Partial<UiDashNumberFormat> }).dash_number_format;
}

/** The setting, complete (the seed fills what the server did not send). */
export function useDashNumberFormatSettings(): UiDashNumberFormat {
  const d = (useUiFeatures() as unknown as { dash_number_format?: Partial<UiDashNumberFormat> }).dash_number_format;
  return { ...DASH_NUMBER_FORMAT_SEED, ...d };
}
