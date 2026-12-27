import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** Gap 12 (contract 0.15.4084): inbound integrations. Off by default; Settings > Alerts > Inbound. */
interface InboundKey { key_id: string; status: "active" | "revoked"; created_at: string; expires_at: string | null; last_used_at: string | null }
export interface InboundSource {
  id: string;
  code: string;
  label: string;
  register_key: string;
  record_type: string | null;
  site_id: string | null;
  field_map: { from: string; to: string }[];
  enabled: boolean;
  dry_run: boolean;
  daily_cap: number;
  rate_per_min: number;
  ip_allowlist: string[];
  pull_url: string | null;
  pull_interval_min: number;
  pull_last_at: string | null;
  pull_token: boolean;
  retry_policy_enabled?: boolean;
  retry_max_attempts?: number;
  retry_backoff_base_seconds?: number;
  retry_backoff_multiplier?: number;
  retry_backoff_max_seconds?: number;
  retry_jitter_percent?: number;
  retry_dead_letter_enabled?: boolean;
  retry_alert_enabled?: boolean;
  retry_alert_on?: "dead" | "retry" | "both";
  archived: boolean;
  mode: "create_draft" | "propose_change";
  match_field: string | null;
  pending_proposals: number;
  link_id?: string | null;
  match_mode?: "create" | "match" | "upsert";
  match_key?: string | null;
  ops_enabled?: boolean;
  rev: number;
  keys: InboundKey[];
  today: { accepted: number; dry_run: number; rejected: number; retry: number };
}
export interface InboundOverview { sources: InboundSource[] }
export interface InboundRequest {
  id: string;
  key_id: string | null;
  received_at: string;
  ip: string | null;
  status: "accepted" | "dry_run" | "rejected" | "retry" | "dead";
  reason: string | null;
  mapped: Record<string, unknown> | null;
  record_id: string | null;
  attempts: number;
  can_retry: boolean;
}
export interface InboundSourceInput {
  code: string;
  label: string;
  register_key: string;
  record_type: string | null;
  site_id: string | null;
  field_map: { from: string; to: string }[];
  enabled: boolean;
  dry_run: boolean;
  daily_cap: number;
  rate_per_min: number;
  ip_allowlist: string[];
  reason: string;
}

const KEY = ["inboundIntegrations"];
const BASE = "/settings/integrations/inbound";

export const useInbound = () => useQuery({ queryKey: KEY, queryFn: () => api.get<InboundOverview>(BASE) });
export const useInboundRequests = (id: string | null) =>
  useQuery({ queryKey: ["inboundRequests", id], enabled: !!id, queryFn: () => api.get<{ items: InboundRequest[] }>(`${BASE}/sources/${id}/requests`) });

export function useSaveInboundSource() {
  const qc = useQueryClient();
  return useMutation<InboundOverview, ApiError, { id?: string; rev?: number; body: InboundSourceInput }>({
    mutationFn: ({ id, rev, body }) => (id ? api.put(`${BASE}/sources/${id}`, { body, version: rev }) : api.post(`${BASE}/sources`, { body })),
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
export function useAddInboundKey() {
  const qc = useQueryClient();
  return useMutation<{ key_id: string; secret: string; overview: InboundOverview }, ApiError, { id: string; reason: string; expires_at: string | null }>({
    mutationFn: ({ id, reason, expires_at }) => api.post(`${BASE}/sources/${id}/keys`, { body: { reason, expires_at } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useRevokeInboundKey() {
  const qc = useQueryClient();
  return useMutation<InboundOverview, ApiError, { keyId: string; reason: string }>({
    mutationFn: ({ keyId, reason }) => api.post(`${BASE}/keys/${keyId}/revoke`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useRetryInboundRequest() {
  const qc = useQueryClient();
  return useMutation<{ status: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/requests/${id}/retry`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["inboundRequests"] }),
  });
}
export const previewInbound = (id: string, body: Record<string, unknown>) =>
  api.post<{ mapped: Record<string, unknown>; errors: string[]; register_key: string }>(`${BASE}/sources/${id}/preview`, { body: { body } });

export interface InboundPullInput { pull_url: string | null; pull_interval_min: number; pull_token: string | null; clear_token: boolean; reason: string }
export function useSaveInboundPull() {
  const qc = useQueryClient();
  return useMutation<InboundOverview, ApiError, { id: string; body: InboundPullInput }>({
    mutationFn: ({ id, body }) => api.put(`${BASE}/sources/${id}/pull`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
interface InboundRetryPolicyInput {
  retry_policy_enabled: boolean;
  retry_max_attempts: number;
  retry_backoff_base_seconds: number;
  retry_backoff_multiplier: number;
  retry_backoff_max_seconds: number;
  retry_jitter_percent: number;
  retry_dead_letter_enabled: boolean;
  retry_alert_enabled: boolean;
  retry_alert_on: "dead" | "retry" | "both";
  reason: string;
}
export function useSaveInboundRetryPolicy() {
  const qc = useQueryClient();
  return useMutation<InboundOverview, ApiError, { id: string; body: InboundRetryPolicyInput }>({
    mutationFn: ({ id, body }) => api.put(`${BASE}/sources/${id}/retry-policy`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export interface InboundProposal {
  id: string;
  record_id: string;
  patch: Record<string, unknown>;
  current_data: Record<string, unknown> | null;
  status: "pending" | "applied" | "declined" | "stale";
  created_at: string;
  decided_at: string | null;
  decision_reason: string | null;
  result_record_id: string | null;
}
export const useInboundProposals = (id: string | null) =>
  useQuery({ queryKey: ["inboundProposals", id], enabled: !!id, queryFn: () => api.get<{ items: InboundProposal[] }>(`${BASE}/sources/${id}/proposals`) });
export function useSetInboundMode() {
  const qc = useQueryClient();
  return useMutation<InboundOverview, ApiError, { id: string; mode: "create_draft" | "propose_change"; match_field: string | null; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`${BASE}/sources/${id}/mode`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useDecideInboundProposal() {
  const qc = useQueryClient();
  return useMutation<{ status: string; record_id?: string }, ApiError, { id: string; apply: boolean; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`${BASE}/proposals/${id}/decide`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["inboundProposals"] }); void qc.invalidateQueries({ queryKey: KEY }); },
  });
}

export interface InboundFile {
  id: string;
  request_id: string;
  record_id: string;
  register_key: string;
  name: string;
  size_bytes: number;
  status: "held" | "attached" | "discarded" | "purged";
  created_at: string;
  decision_reason: string | null;
}
export const useInboundFiles = (id: string | null) =>
  useQuery({ queryKey: ["inboundFiles", id], enabled: !!id, queryFn: () => api.get<{ items: InboundFile[] }>(`${BASE}/sources/${id}/files`) });
export function useAttachInboundFile() {
  const qc = useQueryClient();
  return useMutation<{ status: string }, ApiError, { id: string; slot_id: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`${BASE}/files/${id}/attach`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["inboundFiles"] }); void qc.invalidateQueries({ queryKey: ["record-slots"] }); },
  });
}
export function useDiscardInboundFile() {
  const qc = useQueryClient();
  return useMutation<{ status: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`${BASE}/files/${id}/discard`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["inboundFiles"] }),
  });
}
