import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1076 (migration 1076): DB-P15: the filter written on printed dashboards and cards and a one-card CSV export (Settings > Screens > Dashboard). */
export interface UiDashPrint { filter_header: boolean; card_csv: boolean }

/** The look before anything is saved (the seed of migration 1076). */
export const DASH_PRINT_SEED: UiDashPrint = { filter_header: false, card_csv: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useDashPrintSettings(): UiDashPrint {
  const d = (useUiFeatures() as unknown as { dash_print?: Partial<UiDashPrint> }).dash_print;
  return { ...DASH_PRINT_SEED, ...d };
}
