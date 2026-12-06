import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/** FT-32 (contract 0.15.5072): the App Marketplace (سوق الإضافات) catalogue and the global external kill switch. */
export type MarketplaceCatalogue = components['schemas']['MarketplaceCatalogue'];
export type MarketplaceCard = components['schemas']['MarketplaceCard'];
export type ExternalSuspended = components['schemas']['ExternalSuspended'];

export const useMarketplace = (enabled = true) =>
  useQuery({ queryKey: ['marketplace'], enabled, retry: false, queryFn: () => api.get<MarketplaceCatalogue>('/settings/marketplace') });

export function useSetExternalSuspended() {
  const qc = useQueryClient();
  return useMutation<ExternalSuspended, ApiError, { version: number; body: { suspended: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/marketplace/external-suspended', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['marketplace'] }),
  });
}
