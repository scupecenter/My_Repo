import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface ReportsConfig {
  logo: boolean;
  header_en: string;
  header_ar: string;
  formats: Record<string, string[]>;
  row_limit: number;
  hidden: string[];
  retention_days: number;
  snapshot_retention_days: number;
  default_recipients_per_team: Record<string, string[]>;
  default_format: 'pdf' | 'xlsx' | 'csv';
  mail_language: 'ar' | 'en' | 'recipient';
  scope: {
    portfolio_key?: string;
    project_key?: string;
    evm_thresholds: { spi_low: number; cpi_low: number };
    health_bands: { green: number; amber: number };
    board_default_recipients: string[];
  };
  certified_sources: string[];
}

export interface ReportsSettingsDto {
  config: ReportsConfig;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  can_edit: boolean;
}

/** GET /settings/reports (migration 0897): the Reports settings. */
export const useReportsSettings = () => useQuery({ queryKey: ['reportsSettings'], queryFn: () => api.get<ReportsSettingsDto>('/settings/reports') });

export const useSaveReportsSettings = () => {
  const qc = useQueryClient();
  return useMutation<ReportsSettingsDto, ApiError, { version: number; reason: string; patch: Partial<ReportsConfig> }>({
    mutationFn: ({ version, reason, patch }) => api.put('/settings/reports', { version, body: { reason, ...patch } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reportsSettings'] }),
  });
};
