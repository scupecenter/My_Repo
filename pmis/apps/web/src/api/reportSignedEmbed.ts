import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface SignedEmbedSettings {
  max_views_cap: number;
  min_password_length: number;
  max_failed_attempts: number;
  lock_minutes: number;
  rate_per_minute: number;
  notify_at_pct: number;
  version: number;
}

export interface SignedEmbed {
  id: string;
  report_key: string;
  label: string;
  as_of: string;
  row_count: number;
  expires_at: string | null;
  revoked_at: string | null;
  max_views: number | null;
  open_count: number;
  last_opened_at: string | null;
  has_password: boolean;
  locked_until: string | null;
  created_at: string;
}

export interface SignedEmbedMeta {
  report_key: string;
  label: string;
  has_password: boolean;
  max_views: number | null;
  open_count: number;
  expires_at: string | null;
  as_of: string;
  row_count: number;
}

export interface SignedEmbedOpen {
  ok: boolean;
  report_key: string;
  label: string;
  snapshot: Record<string, unknown>;
  as_of: string;
  row_count: number;
  open_count: number;
  max_views: number | null;
  has_password: boolean;
}

/** The public page of a signed embed: /public/reports/<token> (the API lives under /api/v1/public/reports/<token>). */
export const embedUrl = (token: string) => `/public/reports/${token}`;

/** Signed embeds (C1-17, migration 10324): view limit + optional password, signed embed only. */
export const useSignedEmbedSettings = (enabled = true) =>
  useQuery({
    queryKey: ['report-signed-embed-settings'],
    enabled,
    retry: false,
    queryFn: () => api.get<SignedEmbedSettings>('/reports/signed-embeds/settings'),
  });

export const useSignedEmbeds = (enabled = true) =>
  useQuery({
    queryKey: ['report-signed-embeds'],
    enabled,
    retry: false,
    queryFn: () => api.get<SignedEmbed[]>('/reports/signed-embeds'),
  });

export const useCreateSignedEmbed = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { report_key: string; label?: string; snapshot: Record<string, unknown>; days: number; max_views?: number | null; password?: string | null; reason: string }) =>
      api.post<SignedEmbed & { token: string }>('/reports/signed-embeds', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-signed-embeds'] }),
  });
};

export const useSetEmbedPassword = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { password: string; reason: string }) =>
      api.post<{ id: string; has_password: boolean }>(`/reports/signed-embeds/${id}/password`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-signed-embeds'] }),
  });
};

export const useRemoveEmbedPassword = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) =>
      api.delete<{ id: string; has_password: boolean }>(`/reports/signed-embeds/${id}/password`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-signed-embeds'] }),
  });
};

export const useSetEmbedLimit = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { max_views: number | null; reason: string }) =>
      api.put<{ id: string; max_views: number | null; open_count: number }>(`/reports/signed-embeds/${id}/limit`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-signed-embeds'] }),
  });
};

export const useRevokeSignedEmbed = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) =>
      api.post<{ id: string; revoked: boolean }>(`/reports/signed-embeds/${id}/revoke`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-signed-embeds'] }),
  });
};

export const useEmbedMeta = (token: string, enabled = true) =>
  useQuery({
    queryKey: ['report-signed-embed-meta', token],
    enabled: enabled && token.length > 0,
    retry: false,
    queryFn: () => api.get<SignedEmbedMeta>(`/public/reports/${token}`),
  });

export const useOpenSignedEmbed = (token: string) =>
  useMutation({
    mutationFn: (body: { password?: string | null }) =>
      api.post<SignedEmbedOpen>(`/public/reports/${token}/open`, { body }),
  });
