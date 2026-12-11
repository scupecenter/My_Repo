import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** C1-10 (migration 10301): impact preview (E2), where-used on report settings and the header/logo preview. */

export interface WhereUsedEntry {
  kind: string;
  label: string;
  href: string | null;
  detail: string;
}

export interface WhereUsed {
  key: string;
  uses: WhereUsedEntry[];
  total: number;
  hidden: number;
}

export interface SettingImpact {
  kind: string;
  label: string;
  href: string | null;
  severity: 'high' | 'medium' | 'low';
  detail: string;
}

export interface ImpactPreview {
  key: string;
  current: unknown;
  proposed: unknown;
  impacts: SettingImpact[];
  requires_confirmation: boolean;
  audit_note: string;
}

export interface HeaderPreview {
  html: string;
  logo: { present: boolean; url: string | null };
  format: string;
}

export const REPORT_SETTING_KEYS = [
  'reports.formats_by_role', 'reports.hidden', 'reports.row_limit', 'reports.retention_days',
  'reports.snapshot_retention_days', 'reports.default_recipients_per_team', 'reports.default_format',
  'reports.mail_language', 'reports.public_share', 'reports.company_contacts',
  'reports.header_text_en', 'reports.header_text_ar',
] as const;

export const useReportWhereUsed = (key: string) =>
  useQuery({ queryKey: ['reportWhereUsed', key], queryFn: () => api.get<WhereUsed>(`/settings/reports/where-used?key=${encodeURIComponent(key)}`), enabled: key.length > 0 });

export function useReportImpactPreview() {
  return useMutation<ImpactPreview, ApiError, { key: string; proposed: unknown }>({
    mutationFn: (body) => api.post('/settings/reports/impact-preview', { body }),
  });
}

export function useReportHeaderPreview() {
  return useMutation<HeaderPreview, ApiError, { header_text_en: string; header_text_ar: string; mail_language: 'ar' | 'en'; format: 'xlsx' | 'pdf' }>({
    mutationFn: (body) => api.post('/settings/reports/header-preview', { body }),
  });
}
