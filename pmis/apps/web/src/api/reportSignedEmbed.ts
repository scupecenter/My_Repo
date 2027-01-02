import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/**
 * Signed embeds are one engine: the survivor store is report_embeds
 * (saved-view definition, session-required, HMAC token, row scope, export
 * and sharing locks, optional password + lockout, view limit). This module
 * is only a consumer of its /reports/embeds routes — there is no second
 * embed store and no public link; opening needs a session and the
 * viewer's own grants.
 */
export interface SignedEmbed {
  id: string;
  report_view_id: string;
  report_name?: string;
  label: string;
  expires_at: string | null;
  revoked_at: string | null;
  max_views: number | null;
  view_count: number;
  last_opened_at: string | null;
  locked_until?: string | null;
  has_password: boolean;
  created_at: string;
}

/** The signed-embed page (session required): /embed/reports/<token>. */
export const embedUrl = (token: string) => `/embed/reports/${token}`;

export const useSignedEmbeds = (enabled = true) =>
  useQuery({
    queryKey: ['report-embeds'],
    enabled,
    retry: false,
    queryFn: async () => (await api.get<{ items: SignedEmbed[] }>('/reports/embeds')).items,
  });

export const useCreateSignedEmbed = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { report_view_id: string; label?: string; days?: number; max_views?: number | null; password?: string; reason: string }) =>
      api.post<SignedEmbed & { token: string; path: string }>('/reports/embeds', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

export const useSetEmbedPassword = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { password: string; reason: string }) =>
      api.post<{ id: string; has_password: boolean }>(`/reports/embeds/${id}/password`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

export const useRemoveEmbedPassword = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) =>
      api.del<{ id: string; has_password: boolean }>(`/reports/embeds/${id}/password`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

export const useSetEmbedLimit = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { max_views: number | null; reason: string }) =>
      api.put<{ id: string; max_views: number | null; view_count: number }>(`/reports/embeds/${id}/limit`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

export const useRevokeSignedEmbed = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) =>
      api.post<{ id: string; revoked_at: string }>(`/reports/embeds/${id}/revoke`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};
