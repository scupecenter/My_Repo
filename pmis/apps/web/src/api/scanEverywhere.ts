import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Item 3 (migration 1485, contract 0.15.1485): global Scan. A draft: the switch is off by default. */
export interface ScanEverywherePublic { enabled: boolean }
export interface ScanEverywhereSetting extends ScanEverywherePublic { version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }

/** The switch, for any signed-in user. While it is off (or not loaded) the top bar shows no Scan button. */
export const useScanEverywhereSwitch = () => useQuery({ queryKey: ['scan-everywhere'], retry: false, staleTime: 60_000, queryFn: () => api.get<ScanEverywherePublic>('/scan-settings') });
export const useScanEverywhereSetting = () => useQuery({ queryKey: ['scan-everywhere-setting'], retry: false, queryFn: () => api.get<ScanEverywhereSetting>('/settings/scan-everywhere') });
export const useSetScanEverywhere = () => {
  const qc = useQueryClient();
  return useMutation<ScanEverywhereSetting, ApiError, { version: number; reason: string; enabled: boolean }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/scan-everywhere', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['scan-everywhere-setting'] }); void qc.invalidateQueries({ queryKey: ['scan-everywhere'] }); },
  });
};
