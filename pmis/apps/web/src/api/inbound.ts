import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** FT-06: inbound webhooks. Off by default; Settings > Alerts > Inbound. */
export interface InboundSource {
  id: string;
  label: string;
  recipients: string[];
  recipient_names: string[];
  link_path: string | null;
  active: boolean;
  archived_at: string | null;
  last_received_at: string | null;
  updated_at: string;
  accepted: number;
  rejected: number;
}
export interface InboundOverview {
  enabled: boolean;
  locked: boolean;
  version: number;
  sources: InboundSource[];
}
export interface InboundSaved extends InboundOverview {
  source_id: string;
  url_path: string;
  /** Present once, when the secret was made or rotated. */
  secret?: string;
}
export interface InboundEvent {
  id: string;
  source: string;
  status: "accepted" | "rejected" | "duplicate";
  reason: string | null;
  notified: number;
  created_at: string;
}
export interface InboundSourceInput {
  label: string;
  recipients: string[];
  link_path: string | null;
  active: boolean;
  rotate_secret: boolean;
  reason: string;
}

const KEY = ["inboundIntegrations"];
const BASE = "/settings/integrations/inbound";

export const useInbound = () => useQuery({ queryKey: KEY, queryFn: () => api.get<InboundOverview>(BASE) });
export const useInboundEvents = () => useQuery({ queryKey: ["inboundEvents"], queryFn: () => api.get<{ items: InboundEvent[] }>(`${BASE}/events`) });

export function useSetInboundEnabled() {
  const qc = useQueryClient();
  return useMutation<InboundOverview, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put(`${BASE}/enabled`, { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useSaveInboundSource() {
  const qc = useQueryClient();
  return useMutation<InboundSaved, ApiError, { id?: string; body: InboundSourceInput }>({
    mutationFn: ({ id, body }) => (id ? api.put(`${BASE}/sources/${id}`, { body }) : api.post(`${BASE}/sources`, { body })),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useArchiveInboundSource() {
  const qc = useQueryClient();
  return useMutation<InboundOverview, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/sources/${id}/archive`, { body: { archived: true, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
