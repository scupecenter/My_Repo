import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** The sealed dormant SMTP/VAPID store (migration 9624): entered in Settings, OFF by default, secret write-only
 * (has_secret only). Saving never activates SMTP/VAPID/JOBS; effective_enabled stays false while the gate stands. */
export interface TransportSetting {
  channel: 'smtp' | 'vapid';
  enabled: boolean;
  config: Record<string, unknown>;
  has_secret: boolean;
  version: number;
  updated_at: string | null;
  effective_enabled: boolean;
  activation_gate: string;
}
export interface TransportSettingInput {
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
