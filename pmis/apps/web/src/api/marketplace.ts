import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** FT-32 (contract 0.15.5070): the app marketplace catalogue, Administration > Settings > Screens > Marketplace. Read only in slice 1. */
export type MarketplaceCatalogue = components['schemas']['MarketplaceCatalogue'];
export type MarketplaceCard = components['schemas']['MarketplaceCard'];

export const useMarketplace = (enabled = true) =>
  useQuery({ queryKey: ['marketplace'], enabled, retry: false, queryFn: () => api.get<MarketplaceCatalogue>('/settings/marketplace') });
