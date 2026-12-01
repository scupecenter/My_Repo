import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** The product name as a setting (contract 0.15.1821, migration 1821): user-visible text names the product from it; the calendar feeds name their calendar from it. */
export type UiProductName = components['schemas']['UiProductName'];

export const useUiProductName = (enabled = true) =>
  useQuery({ queryKey: ['product-name'], enabled, staleTime: 300_000, retry: false, queryFn: () => api.get<UiProductName>('/settings/product-name') });

/** PUT /settings/product-name: a System Admin or an all-regions delegate of admin.settings, a reason and If-Match. */
export function useSetProductName() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { product_name: string; reason: string; version: number }) =>
      api.put<UiProductName>('/settings/product-name', { version: v.version, body: { product_name: v.product_name, reason: v.reason } }),
    onSuccess: (r) => qc.setQueryData(['product-name'], r),
  });
}
