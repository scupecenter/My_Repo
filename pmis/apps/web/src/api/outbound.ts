import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** 0.15.475 (D8): outbound notifications to a webhook or an email address. Off by default; Settings > Alerts > Outbound. */
export interface OutboundDestination {
  id: string;
  kind: "webhook" | "email" | "chat";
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
}
export interface OutboundDestinationInput {
  kind: "webhook" | "email" | "chat";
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

export interface OutboundTestConnectionResult {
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
