import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { ContractorImpactPreview, GecolImpactPreview, IdleImpactPreview, WipImpactPreview } from './types';
import type { ContractorImpactPreview, IdleImpactPreview, WipImpactPreview } from './types';

export function useImpactPreview<T extends IdleImpactPreview | WipImpactPreview | ContractorImpactPreview | GecolImpactPreview>(key: T['key'], body: Record<string, unknown>) {
/** SL-7 (0.15.941): what a proposed value of a setting would change. A read: the dialog asks once for the value it is about to save; nothing is stored. */
export function useImpactPreview<T extends IdleImpactPreview | WipImpactPreview | ContractorImpactPreview>(key: T['key'], body: Record<string, unknown>) {
  return useQuery<T, ApiError>({
    queryKey: ['setting-impact', key, JSON.stringify(body)],
    queryFn: () => api.post<T>('/settings/impact-preview', { body: { key, body } }),
    staleTime: 0, gcTime: 0, retry: false,
  });
}
