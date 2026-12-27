import { useRequeueDelivery, useTestDestination } from "./outbound-delivery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** 0.15.475 (D8): outbound notifications to a webhook or an email address. Off by default; Settings > Alerts > Outbound. */
export type OutboundKind = "webhook" | "email" | "chat" | "whatsapp" | "sms" | "telegram" | "mock" | (string & {});
export type ChannelKey = "whatsapp" | "sms" | "telegram" | "mock" | (string & {});
export interface CustomChannelDefinition { key: string; label_en: string; label_ar: string; enabled: boolean; endpoint: string; method: "POST" | "PUT"; auth: "none" | "bearer" | "basic" | "api_key_header" | "hmac_sha256"; auth_header?: string; timestamp_header?: string; nonce_header?: string; delivery_header?: string; sender: string; payload_template: string; templates: Record<string, string>; events: string[]; max_text: number; max_attempts: number; backoff_minutes: number[]; headers?: Record<string, string> }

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
  provider: "default" | "custom";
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
}
export interface OutboundChannels {
  master_enabled: boolean;
  locked: boolean;
  channels: OutboundChannel[];
}
export interface OutboundChannelInput {
  reason: string;
  enabled: boolean;
  provider?: "default" | "custom";
  sender: string;
  secret?: string;
  clear_key?: boolean;
  to_recipient?: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version?: number;
  activation_proof?: { v: 1; exp: number; mac: string };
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
  activation_proof?: { v: 1; exp: number; mac: string };
  reason: string;
}

const KEY = ["outboundIntegrations"];
const BASE = "/settings/integrations/outbound";

export const useOutbound = () => useQuery({ queryKey: KEY, queryFn: () => api.get<OutboundOverview>(BASE) });
export const useOutboundDeliveries = (cursor?: string) =>
  useQuery({ queryKey: ["outboundDeliveries", cursor ?? ""], queryFn: () => api.get<{ items: OutboundDelivery[]; next_cursor: string | null; total: number }>(`${BASE}/deliveries`, { query: cursor ? { cursor } : undefined }) });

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

export function useAddCustomChannel() {
  const qc = useQueryClient();
  return useMutation<OutboundChannels, ApiError, { reason: string; definition: CustomChannelDefinition; secret?: string }>({
    mutationFn: (body) => api.post(`${BASE}/channels/custom`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundChannels"] }),
  });
}

export const useTestOutboundDestination = useTestDestination;
export const useRequeueOutboundDelivery = () => useRequeueDelivery("outboundChannels");

interface OutboundTestConnectionResult {
  ok: boolean; detail: string; fingerprint: string | null;
  activation_proof: { v: 1; exp: number; mac: string } | null;
  activation_proof_expires_at?: string;
}
export function useTestOutboundConnection() {
  return useMutation<OutboundTestConnectionResult, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/destinations/${id}/test-connection`, { body: { reason } }),
  });
}
export function useDeleteOutboundDestination() {
  const qc = useQueryClient();
  return useMutation<{ deleted: boolean }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`${BASE}/destinations/${id}`, { query: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useTestCustomChannel() {
  return useMutation<OutboundTestConnectionResult, ApiError, { key: string; reason: string }>({
    mutationFn: ({ key, reason }) => api.post(`${BASE}/channels/${key}/test-connection`, { body: { reason } }),
  });
}
export function useDeleteCustomChannel() {
  const qc = useQueryClient();
  return useMutation<{ deleted: boolean }, ApiError, { key: string; reason: string }>({
    mutationFn: ({ key, reason }) => api.del(`${BASE}/channels/${key}`, { query: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["outboundChannels"] }); void qc.invalidateQueries({ queryKey: KEY }); },
  });
}

/** Central catalogue tab 2 (packages 6/9): entries, report rows, mobile status. */
export interface OutboundCataloguePackage {
  key: string; packageNo: number; labelEn: string; labelAr: string;
  catalogId: string; tab: 2; tabKey: "messaging_notifications";
  tabLabelEn: string; tabLabelAr: string; direction: "inbound_outbound";
  fieldMap: { source: string; target: string; required?: boolean; fk_entity?: string }[];
  conflictPolicy: "manual" | "external_wins" | "local_wins" | "newest_wins";
  defaultEnabled: false; secretFields: string[]; nativeFeatures: string[];
  pagination: "none";
}
export interface OutboundCatalogue {
  tab: 2; tab_key: "messaging_notifications"; tab_label_en: string; tab_label_ar: string;
  packages: OutboundCataloguePackage[];
  report_rows: Record<string, unknown>[];
  mobile_status: { key: string; catalog_id: string; tab: 2; label: string; enabled: boolean }[];
  mobile_status_ar: { key: string; catalog_id: string; tab: 2; label: string; enabled: boolean }[];
}
export const useOutboundCatalogue = () =>
  useQuery({ queryKey: ["outboundCatalogue"], queryFn: () => api.get<OutboundCatalogue>(`${BASE}/catalogue`) });
export interface OutboundInboundInput {
  reason: string; destination_id: string; external_id: string;
  row: Record<string, unknown>;
  field_map: { source: string; target: string; required?: boolean;
    transform?: "trim" | "lower" | "upper" | "number" | "boolean" | "iso_date";
    fk_entity?: string; default_value?: unknown }[];
  conflict_policy?: "manual" | "external_wins" | "local_wins" | "newest_wins";
  local?: Record<string, unknown> | null;
  provider_updated_at?: string | null;
  local_updated_at?: string | null;
  fk_links?: Record<string, Record<string, string>>;
}
export function useOutboundInboundApply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: OutboundInboundInput) => api.post(`${BASE}/inbound`, { body: input }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  });
}
