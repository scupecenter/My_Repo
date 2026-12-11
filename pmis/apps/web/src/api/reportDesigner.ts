import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export type DesignElementKind = 'text' | 'image' | 'table' | 'chart' | 'header' | 'logo' | 'footer';
export interface DesignElement {
  kind: DesignElementKind;
  grid_row?: number;
  grid_col?: number;
  col_span?: number;
  row_span?: number;
  z_index?: number;
  text?: string;
  src?: string;
  source?: string;
}
export interface PrintLayout { page?: 'A4' | 'A3' | 'Letter'; orientation?: 'portrait' | 'landscape'; margins_mm?: number }
export interface ReportDesign {
  id: string;
  report_key: string;
  version: number;
  elements: DesignElement[];
  print_layout: PrintLayout;
  shared: boolean;
  updated_at: string | null;
}
export interface DesignerTemplate { key: string; name_en: string; name_ar: string; elements: DesignElement[] }
export interface DesignerSettings {
  version: number;
  enabled: boolean;
  enabled_roles: string[];
  default_template: string;
  templates: DesignerTemplate[];
  updated_at: string | null;
  updated_by: string | null;
}
export interface ReportDesignsResponse { report_key: string; designer: DesignerSettings; shared: ReportDesign | null; mine: ReportDesign | null }

/**
 * C1-5 (10280): the report layout designer as a settings panel. No drag-and-drop: elements are placed by numbered
 * grid rows and columns and moved with up/down buttons. A saved design is the caller's own; the shared default is
 * written only by a System Admin.
 */
export const useReportDesigns = (reportKey: string) =>
  useQuery({ queryKey: ['reportDesigns', reportKey], queryFn: () => api.get<ReportDesignsResponse>(`/reports/designer/${encodeURIComponent(reportKey)}`) });

export const useSaveReportDesign = (reportKey: string) => {
  const qc = useQueryClient();
  return useMutation<ReportDesign, ApiError, { elements: DesignElement[]; print_layout?: PrintLayout; shared?: boolean }>({
    mutationFn: (body) => api.put(`/reports/designer/${encodeURIComponent(reportKey)}`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reportDesigns', reportKey] }),
  });
};

export const useDeleteReportDesign = (reportKey: string) => {
  const qc = useQueryClient();
  return useMutation<ReportDesignsResponse, ApiError, { shared?: boolean }>({
    mutationFn: ({ shared }) => api.del(`/reports/designer/${encodeURIComponent(reportKey)}${shared ? '?shared=true' : ''}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reportDesigns', reportKey] }),
  });
};

export const useDesignerSettings = () =>
  useQuery({ queryKey: ['designerSettings'], queryFn: () => api.get<DesignerSettings>('/reports/designer/settings') });

export const useSetDesignerSettings = () => {
  const qc = useQueryClient();
  return useMutation<DesignerSettings, ApiError, { version: number; enabled: boolean; enabled_roles: string[]; default_template?: string; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/reports/designer/settings', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['designerSettings'] }),
  });
};
