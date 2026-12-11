import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile, type ApiError } from './client';

/** PMO-10 export: one site package per site (pdf, xlsx, docx or png), and many sites at once in a zip. */
export type PmoExportFormat = 'pdf' | 'xlsx' | 'docx' | 'png';
export type PmoExportKind = 'site_package' | 'bulk';

export interface PmoExportSettings {
  default_format: PmoExportFormat;
  pdf_orientation: 'portrait' | 'landscape';
  site_row_cap: number;
  bulk_max_sites: number;
  include_cover: boolean;
  notify_on_done: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

export interface PmoExportJob {
  id: string;
  kind: 'pmo_export';
  export_kind: PmoExportKind;
  format: PmoExportFormat;
  parts: string[];
  site_id?: string;
  site_code?: string | null;
  site_ids?: string[];
  skipped?: { site_id: string; site_code: string | null; reason: string }[];
  job_id: string;
  created_at: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'expired';
  as_of: string;
  row_count: number | null;
  expires_at: string | null;
  progress: number;
  error?: string;
}

export type PmoExportSettingsInput = {
  reason: string;
  default_format: PmoExportFormat;
  pdf_orientation: 'portrait' | 'landscape';
  site_row_cap: number;
  bulk_max_sites: number;
  include_cover: boolean;
  notify_on_done: boolean;
};

export const usePmoExportSettings = () => useQuery({ queryKey: ['pmoExportSettings'], queryFn: () => api.get<PmoExportSettings>('/settings/pmo-exports') });

export const useSavePmoExportSettings = () => {
  const qc = useQueryClient();
  return useMutation<PmoExportSettings, ApiError, { version: number; body: PmoExportSettingsInput }>({
    mutationFn: ({ version, body }) => api.put('/settings/pmo-exports', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoExportSettings'] }),
  });
};

export const usePmoExports = (enabled = true) => useQuery({
  queryKey: ['pmoExports'],
  queryFn: () => api.get<{ items: PmoExportJob[] }>('/pmo/exports').then((r) => r.items),
  enabled,
  refetchInterval: (query) => (((query.state.data ?? []).some((j) => j.status === 'queued' || j.status === 'running')) ? 1000 : false),
});

export const useStartSitePackage = () => {
  const qc = useQueryClient();
  return useMutation<PmoExportJob, ApiError, { site_id: string; format?: PmoExportFormat; parts?: string[] }>({
    mutationFn: (body) => api.post('/pmo/exports/site-package', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoExports'] }),
  });
};

export const useStartBulkExport = () => {
  const qc = useQueryClient();
  return useMutation<PmoExportJob, ApiError, { site_ids: string[]; format?: PmoExportFormat; parts?: string[] }>({
    mutationFn: (body) => api.post('/pmo/exports/bulk', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoExports'] }),
  });
};

/** Downloads the finished file of a PMO export (the requester's own only). */
export const downloadPmoExport = (id: string) => downloadFile(`/pmo/exports/${id}/download`);
