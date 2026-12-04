import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1769 (migration 1769): the HSE and quality hub on the company page. The cards, the register keys each count card reads and the quality warning level (Settings > Screens > HSE and quality hub). */
export const HSE_WIDGETS = ['quality', 'snags', 'ncr', 'incidents', 'permits', 'inspections'] as const;
export type HseWidget = (typeof HSE_WIDGETS)[number];
export const HSE_KEY_CARDS = ['ncr', 'incidents', 'permits', 'inspections'] as const;
export type HseKeyCard = (typeof HSE_KEY_CARDS)[number];
export interface UiHseHub { widgets: Record<HseWidget, boolean>; keys: Record<HseKeyCard, string[]>; fail_warn_pct: number }

/** The look before anything is saved (the seed of migration 1769). */
export const HSE_HUB_SEED: UiHseHub = {
  widgets: { quality: true, snags: true, ncr: true, incidents: true, permits: true, inspections: true },
  keys: { ncr: ['ncr'], incidents: ['incidents'], permits: ['permits'], inspections: ['inspections'] },
  fail_warn_pct: 10,
};

/** The setting, complete (the seed fills what the server did not send). */
export function useHseHubSettings(): UiHseHub {
  const d = (useUiFeatures() as unknown as { hse_hub?: Partial<UiHseHub> }).hse_hub;
  return { widgets: { ...HSE_HUB_SEED.widgets, ...d?.widgets }, keys: { ...HSE_HUB_SEED.keys, ...d?.keys }, fail_warn_pct: d?.fail_warn_pct ?? HSE_HUB_SEED.fail_warn_pct };
}
