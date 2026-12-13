import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface ReportEmbed {
  id: string;
  report_view_id: string;
  report_name: string;
  label: string;
  row_scope: Record<string, unknown>;
  created_by: string;
  created_by_name: string;
  created_at: string;
  expires_at: string;
  max_views: number | null;
  view_count: number;
  last_opened_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  has_password: boolean;
  locked_until: string | null;
  mine: boolean;
}

export interface ReportEmbedCreateBody {
  report_view_id: string;
  label?: string;
  params?: Record<string, string | number | boolean>;
  row_scope?: { region_id?: number; portfolio_key?: string; project_key?: string };
  days?: number;
  max_views?: number | null;
  password?: string;
  reason: string;
}

export interface ReportEmbedResolve {
  id: string;
  report_view_id: string;
  label: string;
  params: Record<string, unknown>;
  row_scope: Record<string, unknown>;
  expires_at: string;
  max_views: number | null;
  view_count: number;
}

/** Signed embeds for the executive portal (H-16, P1-12; 0.15.10144): the signed, revocable, expiring envelope for one saved-view report. The opener signs in and sees their own data. */
export const useReportEmbeds = (enabled = true) =>
  useQuery({
    queryKey: ['report-embeds'],
    enabled,
    retry: false,
    queryFn: () => api.get<{ items: ReportEmbed[] }>('/reports/embeds').then((r) => r.items),
  });

export const useCreateReportEmbed = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReportEmbedCreateBody) =>
      api.post<ReportEmbed & { token: string; path: string }>('/reports/embeds', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

export const useRevokeReportEmbed = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/reports/embeds/${id}/revoke`, { body: { reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

export const embedUrl = (token: string) => `/embed/reports/${token}`;

/** Set/rotate the optional embed password (creator or System Admin; the old password stops working at once). */
export const useSetReportEmbedPassword = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { password: string; reason: string }) =>
      api.post<{ id: string; has_password: boolean }>(`/reports/embeds/${id}/password`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

export const useRemoveReportEmbedPassword = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) =>
      api.del<{ id: string; has_password: boolean }>(`/reports/embeds/${id}/password`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

/** Set/clear the view limit (never below the opens already counted). */
export const useSetReportEmbedLimit = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { max_views: number | null; reason: string }) =>
      api.put<{ id: string; max_views: number | null; view_count: number }>(`/reports/embeds/${id}/limit`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-embeds'] }),
  });
};

/** The envelope of an opened embed (report + params + effective row scope). 404 unknown or tampered, 410 expired or revoked. */
export const useResolveReportEmbed = (token: string) =>
  useQuery({
    queryKey: ['report-embed', token],
    retry: false,
    staleTime: Infinity,
    queryFn: () => api.get<ReportEmbedResolve>(`/embed/reports/${token}`),
  });
