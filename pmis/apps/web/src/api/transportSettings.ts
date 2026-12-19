import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** The sealed SMTP/VAPID settings (migrations 12225/12412): entered in Settings, OFF by default, secret write-only
 * (has_secret only). Saving with enabled=true activates the channel at once from these settings. */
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
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['transportSetting', channel] }); void qc.invalidateQueries({ queryKey: ['mail-status'] }); void qc.invalidateQueries({ queryKey: ['adminWebPush'] }); },
  });
}
