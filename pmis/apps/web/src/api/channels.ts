import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** N-063: the messenger channels (WhatsApp, SMS, Telegram, mock). Every channel is off by default and has no key; the key is write-only (has_key only). */
export type ChannelKey = "whatsapp" | "sms" | "telegram" | "mock" | (string & {});
export interface CustomChannelDefinition { key: string; label_en: string; label_ar: string; endpoint: string; method: "POST" | "PUT"; auth: string; sender: string; payload_template: string; templates: Record<string, string>; events: string[]; max_text: number; max_attempts: number; backoff_minutes: number[] }

export interface OutboundChannel {
  channel: ChannelKey;
  enabled: boolean;
  provider: string;
  definition?: Partial<CustomChannelDefinition>;
  sender: string;
  has_key: boolean;
  /** send to the profile phone of the person a notice is for (whatsapp and sms only) */
  to_recipient?: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version: number;
  updated_at: string | null;
  queued: number;
  held: number;
  sent_24h: number;
  dead_24h: number;
  last_error: string | null;
}

export interface OutboundChannelsOverview {
  master_enabled: boolean;
  locked: boolean;
  channels: OutboundChannel[];
}

export interface OutboundChannelInput {
  reason: string;
  enabled: boolean;
  provider: string;
  sender: string;
  secret?: string;
  clear_key?: boolean;
  to_recipient?: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version: number;
}

const BASE = "/settings/integrations/outbound";

export const useOutboundChannels = () =>
  useQuery({ queryKey: ["outboundChannels"], queryFn: () => api.get<OutboundChannelsOverview>(`${BASE}/channels`) });

export function useSaveOutboundChannel() {
  const qc = useQueryClient();
  return useMutation<OutboundChannelsOverview, ApiError, { key: ChannelKey; body: OutboundChannelInput }>({
    mutationFn: ({ key, body }) => api.put(`${BASE}/channels/${key}`, { version: body.version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundChannels"] }),
  });
}

export function useAddCustomChannel() {
  const qc = useQueryClient();
  return useMutation<OutboundChannelsOverview, ApiError, { reason: string; definition: CustomChannelDefinition; secret?: string }>({
    mutationFn: (body) => api.post(`${BASE}/channels/custom`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundChannels"] }),
  });
}

/** One test message through the real queue and adapter path, to a destination of a channel kind. Refused while the channel is off. */
export function useTestOutboundDestination() {
  const qc = useQueryClient();
  return useMutation<{ delivery_id: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/destinations/${id}/test`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundDeliveries"] }),
  });
}

/** A dead delivery goes back to the queue by one admin action (never automatically). */
export function useRequeueOutboundDelivery() {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/deliveries/${id}/requeue`, { body: { reason } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["outboundDeliveries"] });
      void qc.invalidateQueries({ queryKey: ["outboundChannels"] });
    },
  });
}
