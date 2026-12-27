import { useRequeueDelivery, useTestDestination } from "./outbound-delivery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** 0.15.475 (D8): outbound notifications to a webhook or an email address. Off by default; Settings > Alerts > Outbound. */
export type OutboundKind = "webhook" | "email" | "chat" | "whatsapp" | "sms" | "telegram" | "mock" | (string & {});
export type ChannelKey = "whatsapp" | "sms" | "telegram" | "mock" | (string & {});
export interface CustomChannelDefinition { key: string; label_en: string; label_ar: string; enabled: boolean; endpoint: string; method: "POST" | "PUT"; auth: "none" | "bearer" | "basic" | "api_key_header" | "hmac_sha256"; auth_header?: string; timestamp_header?: string; sender: string; payload_template: string; templates: Record<string, string>; events: string[]; max_text: number; max_attempts: number; backoff_minutes: number[]; headers?: Record<string, string> }

export interface OutboundDestination {
  id: string;
  kind: OutboundKind;
  /** 0.15.2785: signed, or slack / teams for a chat destination (worked out from the URL host). */
  format: "signed" | "slack" | "teams";
  label: string;
  target: string;
  has_secret: boolean;
  events: string[];
  /** Registers a record event applies to; empty means every register. */
  registers: string[];
  active: boolean;
  archived_at: string | null;
  updated_at: string;
  queued: number;
  dead: number;
}
export interface OutboundOverview {
  enabled: boolean;
  locked: boolean;
  version: number;
  event_kinds: string[];
  register_keys: string[];
  destinations: OutboundDestination[];
}
export interface OutboundDelivery {
  id: string;
  destination: string;
  kind: string;
  event: string;
  status: "queued" | "sent" | "dead" | "blocked";
  attempts: number;
  last_status: number | null;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
  /** 0.15.4038 */
  channel: string | null;
  provider_message_id: string | null;
  held_since: string | null;
}

/** 0.15.4038 (N-063): the messenger channels. Every channel is off by default; the key is write-only (has_key only). */
export interface OutboundChannel {
  channel: ChannelKey;
  enabled: boolean;
  provider: "default" | "custom" | "twilio" | "vonage";
  definition?: CustomChannelDefinition | Record<string, never>;
  sender: string;
  has_key: boolean;
  to_recipient: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version: number;
  updated_at: string;
  queued: number;
  held: number;
  sent_24h: number;
  dead_24h: number;
  last_error: string | null;
  /** Migration 999990: the last Test Connection of the saved configuration; enabling needs a fresh (24h) success. */
  last_test_status?: "ok" | "failed" | null;
  last_test_at?: string | null;
  last_test_detail?: string | null;
  test_fresh?: boolean;
}
export interface OutboundChannels {
  master_enabled: boolean;
  locked: boolean;
  channels: OutboundChannel[];
}
export interface OutboundChannelInput {
  reason: string;
  enabled: boolean;
  provider?: "default" | "custom" | "twilio" | "vonage";
  sender: string;
  secret?: string;
  clear_key?: boolean;
  to_recipient?: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version?: number;
}
export interface OutboundDestinationInput {
  kind: OutboundKind;
  format?: "signed" | "slack" | "teams";
  label: string;
  target: string;
  secret?: string;
  events: string[];
  registers: string[];
  active: boolean;
  reason: string;
}

const KEY = ["outboundIntegrations"];
const BASE = "/settings/integrations/outbound";

export const useOutbound = () => useQuery({ queryKey: KEY, queryFn: () => api.get<OutboundOverview>(BASE) });
export const useOutboundDeliveries = () =>
  useQuery({ queryKey: ["outboundDeliveries"], queryFn: () => api.get<{ items: OutboundDelivery[] }>(`${BASE}/deliveries`) });

export function useSetOutboundEnabled() {
  const qc = useQueryClient();
  return useMutation<OutboundOverview, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put(`${BASE}/enabled`, { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useSaveOutboundDestination() {
  const qc = useQueryClient();
  return useMutation<OutboundOverview, ApiError, { id?: string; body: OutboundDestinationInput }>({
    mutationFn: ({ id, body }) => (id ? api.put(`${BASE}/destinations/${id}`, { body }) : api.post(`${BASE}/destinations`, { body })),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useArchiveOutboundDestination() {
  const qc = useQueryClient();
  return useMutation<OutboundOverview, ApiError, { id: string; archived: boolean; reason: string }>({
    mutationFn: ({ id, archived, reason }) => api.post(`${BASE}/destinations/${id}/archive`, { body: { archived, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const useOutboundChannels = () => useQuery({ queryKey: ["outboundChannels"], queryFn: () => api.get<OutboundChannels>(`${BASE}/channels`) });

export function useSaveOutboundChannel() {
  const qc = useQueryClient();
  return useMutation<OutboundChannels, ApiError, { key: ChannelKey; body: OutboundChannelInput }>({
    mutationFn: ({ key, body }) => api.put(`${BASE}/channels/${key}`, { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["outboundChannels"] });
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
}

export interface OutboundChannelTestResult extends OutboundChannels {
  ok: boolean;
  stale: boolean;
  detail: string;
}

/** POST channels/:key/test-connection (migration 999990): one test message through the saved configuration while the channel is off; enabling is refused until a fresh success. */
export function useTestOutboundChannel() {
  const qc = useQueryClient();
  return useMutation<OutboundChannelTestResult, ApiError, { key: ChannelKey; to: string; reason: string }>({
    mutationFn: ({ key, to, reason }) => api.post(`${BASE}/channels/${key}/test-connection`, { body: { to, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundChannels"] }),
  });
}

export function useAddCustomChannel() {
  const qc = useQueryClient();
  return useMutation<OutboundChannels, ApiError, { reason: string; definition: CustomChannelDefinition; secret?: string }>({
    mutationFn: (body) => api.post(`${BASE}/channels/custom`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundChannels"] }),
  });
}

export const useTestOutboundDestination = useTestDestination;
export const useRequeueOutboundDelivery = () => useRequeueDelivery("outboundChannels");

/** DELETE channels/:key (package 16): complete channel delete from the screen. */
export function useDeleteOutboundChannel() {
  const qc = useQueryClient();
  return useMutation<{ deleted: boolean; channel: string }, ApiError, { key: ChannelKey; reason: string }>({
    mutationFn: ({ key, reason }) => api.del(`${BASE}/channels/${key}`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundChannels"] }),
  });
}

/** Package 16 point 9: WhatsApp/Telegram/SMS read-only Mobile + Report Center surfaces (no secrets or senders). */
export interface OutboundChannelSurface {
  channel: string | null; enabled: boolean; provider: string | null; has_key: boolean;
  queued: number; held: number; sent_24h: number; dead_24h: number;
  last_test_status: string | null; last_test_at: string | null;
}
export interface OutboundMobileSummary {
  surface: "mobile"; connector: "outbound_channels"; read_only: true;
  master_enabled: boolean; locked: boolean; channels_total: number; channels_enabled: number;
  queued: number; held: number; sent_24h: number; dead_24h: number; deliveries_total: number;
  channels: OutboundChannelSurface[];
}
export interface OutboundReportCenter {
  surface: "report_center"; connector: "outbound_channels"; read_only: true; master_enabled: boolean;
  totals: { deliveries: number; sent: number; dead: number; queued: number; blocked: number; channels: number; channels_enabled: number; queued_now: number; held: number; sent_24h: number; dead_24h: number };
  by_channel: { key: string; count: number }[];
  by_status: { key: string; count: number }[];
  by_event: { key: string; count: number }[];
  channels: OutboundChannelSurface[];
  recent: { id: string | null; channel: string | null; kind: string | null; event: string | null; status: string | null; attempts: number; created_at: string | null; sent_at: string | null }[];
}
export const useOutboundMobileSummary = () =>
  useQuery({ queryKey: ["outboundMobileSummary"], queryFn: () => api.get<OutboundMobileSummary>(`${BASE}/mobile-summary`) });
export const useOutboundReportCenter = () =>
  useQuery({ queryKey: ["outboundReportCenter"], queryFn: () => api.get<OutboundReportCenter>(`${BASE}/report-center`) });
