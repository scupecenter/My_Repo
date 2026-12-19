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


/** Install from file: test, install, enable/disable and wipe a package; no code runs from it. */
export type InstalledPackage = {
  key: string; kind: 'custom_register' | 'language_pack'; name_en: string; name_ar: string | null;
  version: string; enabled: boolean; register_key: string | null; installed_at: string;
};
export const usePackages = () =>
  useQuery({ queryKey: ['marketplace-packages'], retry: false,
    queryFn: () => api.get<{ items: InstalledPackage[]; version: number }>('/settings/marketplace/packages') });
const pkgForm = (file: File, reason?: string) => {
  const fd = new FormData(); fd.append('file', file);
  if (reason !== undefined) fd.append('reason', reason);
  return fd;
};
export const useTestPackage = () => useMutation<{ ok: boolean; detail: string }, ApiError, File>({
  mutationFn: (file) => api.post('/settings/marketplace/packages/test', { body: pkgForm(file) }),
});
export const useInstallPackage = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { file: File; reason: string }>({
    mutationFn: ({ file, reason }) => api.post('/settings/marketplace/packages/install', { body: pkgForm(file, reason) }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['marketplace'] }); void qc.invalidateQueries({ queryKey: ['marketplace-packages'] }); },
  });
};
export const useSetPackageEnabled = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { key: string; enabled: boolean; reason: string }>({
    mutationFn: ({ key, enabled, reason }) => api.put(`/settings/marketplace/packages/${key}/enabled`, { body: { enabled, reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['marketplace'] }); void qc.invalidateQueries({ queryKey: ['marketplace-packages'] }); },
  });
};
export const useWipePackage = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { key: string; reason: string }>({
    mutationFn: ({ key, reason }) => api.del(`/settings/marketplace/packages/${key}`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['marketplace'] }); void qc.invalidateQueries({ queryKey: ['marketplace-packages'] }); },
  });
};
