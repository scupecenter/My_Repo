import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.9732 (migration 9732): the Connect Mobile store-prep switch. Off by default; Settings > Connect > Mobile. */
export interface ConnectMobileFeatures {
  enabled: boolean;
  install_prompt: boolean;
  android_twa: boolean;
  ios_wrapper: boolean;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string } | null;
  can_edit?: boolean;
}

export const CONNECT_MOBILE_SEED: Pick<ConnectMobileFeatures, 'enabled' | 'install_prompt' | 'android_twa' | 'ios_wrapper'> =
  { enabled: false, install_prompt: true, android_twa: true, ios_wrapper: true };

export const useConnectMobileFeatures = () =>
  useQuery({ queryKey: ['connect-mobile-features'], queryFn: () => api.get<ConnectMobileFeatures>('/settings/connect-mobile-features') });

export const useSaveConnectMobileFeatures = () => {
  const qc = useQueryClient();
  return useMutation<ConnectMobileFeatures, ApiError, { value: Partial<typeof CONNECT_MOBILE_SEED>; reason: string; version: number }>({
    mutationFn: (v) => api.put<ConnectMobileFeatures>('/settings/connect-mobile-features', { version: v.version, body: { value: v.value, reason: v.reason } }),
    onSuccess: (r) => qc.setQueryData(['connect-mobile-features'], r),
  });
};
