import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface LayoutTemplateDto {
  key: string;
  name_en: string;
  name_ar: string;
  kind: 'narrow_table' | 'cards' | 'chart';
  definition: { density: 'compact' | 'comfortable'; show_totals: boolean; card_fields?: string[]; chart?: { type: string }; print: { page_size: 'A4'; orientation: 'portrait' | 'landscape'; simplified: boolean } };
  scope: 'personal' | 'shared';
  is_default: boolean;
  version: number;
  archived: boolean;
}

export interface LayoutChoice {
  report_key: string;
  template_key: string;
  template: LayoutTemplateDto | null;
  overrides: { hidden_columns?: string[]; column_order?: string[] };
  updated_at: string | null;
}

export interface PrintPreviewResult {
  html: string;
  warnings: string[];
  pages_estimate: number;
  rows: number;
  columns: number;
}

/** Layout templates and print preview (C1-15, migration 10322). */
export const useLayoutTemplates = (enabled = true) =>
  useQuery({
    queryKey: ['report-layout-templates'],
    enabled,
    retry: false,
    queryFn: () => api.get<{ templates: LayoutTemplateDto[] }>('/reports/layouts/templates').then((r) => r.templates),
  });

export const useLayoutChoice = (reportKey: string, enabled = true) =>
  useQuery({
    queryKey: ['report-layout', reportKey],
    enabled: enabled && reportKey.length > 0,
    retry: false,
    queryFn: () => api.get<LayoutChoice>(`/reports/layouts/${reportKey}`),
  });

export const useApplyLayoutTemplate = (reportKey: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { template_key: string; overrides?: LayoutChoice['overrides']; reason: string }) =>
      api.post<LayoutChoice>(`/reports/layouts/${reportKey}/apply`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-layout', reportKey] }),
  });
};

export const useSaveLayoutTemplate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...body }: { key: string; name_en: string; name_ar: string; kind: LayoutTemplateDto['kind']; definition: LayoutTemplateDto['definition']; scope: 'personal' | 'shared'; reason: string }) =>
      api.post<LayoutTemplateDto>(`/reports/layouts/templates/${key}`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-layout-templates'] }),
  });
};

export const usePrintPreview = () =>
  useMutation({
    mutationFn: (body: { template_key: string; title: string; header?: string; footer?: string; logo_text?: string; columns: string[]; rows: Record<string, unknown>[]; totals?: Record<string, number> }) =>
      api.post<PrintPreviewResult>('/reports/layouts/print-preview', { body }),
  });
