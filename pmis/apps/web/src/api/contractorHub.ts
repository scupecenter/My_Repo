import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1045 (migration 1045): the contractor hub on the company page. The cards and the register keys each count card reads (Settings > Screens > Contractor hub). */
export const CONTRACTOR_WIDGETS = ['orders', 'teams', 'score', 'docs', 'snags', 'issues', 'ncr', 'delay'] as const;
export type ContractorWidget = (typeof CONTRACTOR_WIDGETS)[number];
export const CONTRACTOR_KEY_CARDS = ['orders', 'issues', 'ncr', 'delay'] as const;
export type ContractorKeyCard = (typeof CONTRACTOR_KEY_CARDS)[number];
export interface UiContractorHub { widgets: Record<ContractorWidget, boolean>; keys: Record<ContractorKeyCard, string[]> }

/** The look before anything is saved (the seed of migration 1045). */
export const CONTRACTOR_HUB_SEED: UiContractorHub = {
  widgets: { orders: true, teams: true, score: true, docs: true, snags: true, issues: true, ncr: true, delay: true },
  keys: { orders: ['procurement'], issues: ['issues'], ncr: ['ncr'], delay: ['delay_damages'] },
};

/** The setting, complete (the seed fills what the server did not send). */
export function useContractorHubSettings(): UiContractorHub {
  const d = (useUiFeatures() as unknown as { contractor_hub?: Partial<UiContractorHub> }).contractor_hub;
  return { widgets: { ...CONTRACTOR_HUB_SEED.widgets, ...d?.widgets }, keys: { ...CONTRACTOR_HUB_SEED.keys, ...d?.keys } };
}
