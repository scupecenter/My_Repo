import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export type ChatChannel = 'slack' | 'teams' | 'whatsapp';
export interface ChannelCfg { enabled: boolean; workspace?: string; channel?: string; team?: string; provider?: string; template_name?: string; secret_ref?: string }
export interface ChatChannelsSettings {
  version: number;
  enabled: boolean;
  slack: ChannelCfg;
  teams: ChannelCfg;
  whatsapp: ChannelCfg;
  rate_limit_per_hour: number;
  templates: { slack: string; teams: string; whatsapp: string };
  updated_at: string | null;
  updated_by: string | null;
}
export interface ChannelDelivery {
  id: string;
  channel: ChatChannel;
  recipient_key: string;
  kind: string;
  status: 'pending' | 'sent' | 'failed';
  error: string | null;
  created_at: string;
  sent_at: string | null;
}
export interface ChannelPref { channel: ChatChannel; target: string; enabled: boolean }

/** C1-6 (10283): Slack, Teams and WhatsApp as channels of the central notifications unit. */
export const useChatSettings = () =>
  useQuery({ queryKey: ['chatSettings'], queryFn: () => api.get<ChatChannelsSettings>('/notifications/channels/settings') });

export const useSetChatSettings = () => {
  const qc = useQueryClient();
  return useMutation<ChatChannelsSettings, ApiError, { version: number; enabled: boolean; slack: ChannelCfg; teams: ChannelCfg; whatsapp: ChannelCfg; rate_limit_per_hour: number; templates: { slack: string; teams: string; whatsapp: string }; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/notifications/channels/settings', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['chatSettings'] }),
  });
};

export const useChannelTest = () => {
  const qc = useQueryClient();
  return useMutation<{ status: string; delivery_id: string; channel: ChatChannel; note: string }, ApiError, { channel: ChatChannel; target: string }>({
    mutationFn: (body) => api.post('/notifications/channels/test', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['channelDeliveries'] }),
  });
};

export const useChannelDeliveries = (reportKey?: string) =>
  useQuery({
    queryKey: ['channelDeliveries', reportKey ?? ''],
    queryFn: () => api.get<{ items: ChannelDelivery[] }>(`/notifications/channels/deliveries${reportKey ? `?reportKey=${encodeURIComponent(reportKey)}` : ''}`).then((r) => r.items),
  });

export const useChannelPrefs = () =>
  useQuery({ queryKey: ['channelPrefs'], queryFn: () => api.get<{ items: ChannelPref[] }>('/notifications/channels/prefs').then((r) => r.items) });

export const useSaveChannelPref = () => {
  const qc = useQueryClient();
  return useMutation<ChannelPref, ApiError, { channel: ChatChannel; target: string; enabled?: boolean }>({
    mutationFn: (body) => api.put('/notifications/channels/prefs', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['channelPrefs'] }),
  });
};
