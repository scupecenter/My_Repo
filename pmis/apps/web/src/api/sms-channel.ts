import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** SMS channel settings (N-063): the `sms` row of the channels doors of open PR #2819. Every channel is off by default and has no key; the key is write-only (has_key only). */
export type SmsProvider = "default" | "twilio" | "vonage";

export interface SmsChannelRow {
  channel: "sms";
  enabled: boolean;
  provider: string;
  sender: string;
  has_key: boolean;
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

export interface SmsChannelsOverview {
  master_enabled: boolean;
  locked: boolean;
  channels: SmsChannelRow[];
}

export interface SmsChannelInput {
  reason: string;
  enabled: boolean;
  provider: string;
  sender: string;
  secret?: string;
  clear_key?: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version: number;
}

const BASE = "/settings/integrations/outbound";

/** The SMS row of GET /settings/integrations/outbound/channels (null while the channels foundation of #2819 is not installed). */
export const useSmsChannel = () =>
  useQuery({
    queryKey: ["smsChannel"],
    queryFn: async () => {
      const o = await api.get<SmsChannelsOverview>(`${BASE}/channels`);
      return { overview: o, row: o.channels.find((c) => c.channel === "sms") ?? null };
    },
  });

export function useSaveSmsChannel() {
  const qc = useQueryClient();
  return useMutation<SmsChannelsOverview, ApiError, { body: SmsChannelInput }>({
    mutationFn: ({ body }) => api.put(`${BASE}/channels/sms`, { version: body.version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["smsChannel"] });
      void qc.invalidateQueries({ queryKey: ["outboundChannels"] });
    },
  });
}

/** One test message through the real queue and adapter path, to an SMS destination. Refused while the channel or the master switch is off. */
export function useTestSmsDestination() {
  const qc = useQueryClient();
  return useMutation<{ delivery_id: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/destinations/${id}/test`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundDeliveries"] }),
  });
}

/** A dead delivery goes back to the queue by one admin action (never automatically). */
export function useRequeueSmsDelivery() {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/deliveries/${id}/requeue`, { body: { reason } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["outboundDeliveries"] });
      void qc.invalidateQueries({ queryKey: ["smsChannel"] });
    },
  });
}
