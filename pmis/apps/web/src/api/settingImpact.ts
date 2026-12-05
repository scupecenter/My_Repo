import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { ContractorImpactPreview, IdleImpactPreview, WipImpactPreview } from './types';

/** SL-7 (0.15.4101): the health bands and the expiry radar. */
export type BandCounts = { green: number; amber: number; red: number };
export type HealthBandsImpactPreview = {
  key: 'dashboard.health_bands'; snapshot_date: string | null; regions: number; now: BandCounts; after: BandCounts; changed: number;
  global: { score: number; from: keyof BandCounts; to: keyof BandCounts } | null;
  samples: { region_id: number; name_en: string | null; name_ar: string | null; score: number; from: keyof BandCounts; to: keyof BandCounts }[];
};
export type ExpiryRadarImpactPreview = {
  key: 'expiry.radar'; enabled_now: boolean; enabled_after: boolean; now: number; after: number;
  items: { register_key: string; field: string; saved: boolean; proposed: boolean; now: number; after: number; newly: number; left: number }[];
};

/** SL-7 (0.15.941): what a proposed value of a setting would change. A read: the dialog asks once for the value it is about to save; nothing is stored. */
export function useImpactPreview<T extends IdleImpactPreview | WipImpactPreview | ContractorImpactPreview | HealthBandsImpactPreview | ExpiryRadarImpactPreview>(key: T['key'], body: Record<string, unknown>) {
  return useQuery<T, ApiError>({
    queryKey: ['setting-impact', key, JSON.stringify(body)],
    queryFn: () => api.post<T>('/settings/impact-preview', { body: { key, body } }),
    staleTime: 0, gcTime: 0, retry: false,
  });
}
