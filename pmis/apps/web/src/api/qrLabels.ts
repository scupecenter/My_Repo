import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1519 (migration 1519): WH-4, the registers whose records show a QR label button, and the warehouse item label (Settings > Screens > Records). */
export interface UiQrLabels { registers: string[]; warehouse: boolean }

/** The look before anything is saved (the seed of migration 1519): nothing shown. */
export const QR_LABELS_SEED: UiQrLabels = { registers: [], warehouse: false };

export function useQrLabels(): UiQrLabels {
  const d = (useUiFeatures() as unknown as { qr_labels?: Partial<UiQrLabels> }).qr_labels;
  return { ...QR_LABELS_SEED, ...d };
}
