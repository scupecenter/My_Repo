import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** The sealed dormant SMTP/VAPID store (migration 12225): entered in Settings, OFF by default, secret write-only
 * (has_secret only). Saving never activates SMTP/VAPID/JOBS; effective_enabled stays false while the gate stands. */
interface TransportSetting {
  channel: 'smtp' | 'vapid';
  enabled: boolean;
  config: Record<string, unknown>;
  has_secret: boolean;
  version: number;
  updated_at: string | null;
  effective_enabled: boolean;
  activation_gate: string;
}
interface TransportSettingInput {
  enabled: boolean;
  config: Record<string, unknown>;
  secret?: string;
  clear_secret?: boolean;
  reason: string;
  version?: number;
}
const PATH = { smtp: '/admin/mail/transport', vapid: '/admin/web-push/transport' } as const;
export const useTransportSetting = (channel: 'smtp' | 'vapid') =>
  useQuery({ queryKey: ['transportSetting', channel], queryFn: () => api.get<TransportSetting>(PATH[channel]) });
export function useSaveTransportSetting(channel: 'smtp' | 'vapid') {
  const qc = useQueryClient();
  return useMutation<TransportSetting, ApiError, TransportSettingInput>({
    mutationFn: (body) => api.put<TransportSetting>(PATH[channel], { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['transportSetting', channel] }),
  });
}

/** Test Connection on the stored draft; stamps the fingerprint gate (packages 17/49). */
export function useTestTransportSetting() {
  const qc = useQueryClient();
  return useMutation<{ ok: boolean; detail: string; fingerprint: string }, ApiError, void>({
    mutationFn: () => api.post('/admin/mail/transport/test'),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['transportSetting', 'smtp'] }),
  });
}
