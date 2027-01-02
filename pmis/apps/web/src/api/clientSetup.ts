import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { UiAsset } from './types';
import type { SystemIdentifier } from '@/lib/engines';

/** 0.15.10860 (migration 10860): Settings > Client Setup. Client font + default theme: 0.15.12612 (migration 12612). Footer: 0.15.12230 (migration 12230). */
export type ClientFontFamily = 'default' | 'arabic_first' | 'system' | 'serif';
export type ClientDefaultTheme = 'user' | 'light' | 'dark' | 'system';
interface ClientBranding {
  enabled: boolean; client_name: string; short_name: string; primary_color: string; accent_color: string;
  font_family: ClientFontFamily; default_theme: ClientDefaultTheme;
  show_on_login: boolean; show_in_app: boolean; show_in_reports: boolean; show_in_emails: boolean;
  footer_text: string; support_email: string; website: string;
  logo: UiAsset | null; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number;
}
interface ClientTrial {
  enabled: boolean; duration_days: number; started_at: string | null; ends_at: string | null;
  days_remaining: number | null; status: 'disabled' | 'not_started' | 'active' | 'expiring' | 'expired';
  demo_data: 'none' | 'sample' | 'full'; demo_seeded_at: string | null;
  show_banner: boolean; banner_text: string; warn_days: number;
  expiry_behaviour: 'notify_only' | 'read_only' | 'block_signin'; visible_to: 'all' | 'admins';
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number;
}
export interface ClientSetup { branding: ClientBranding; trial: ClientTrial; can_edit: boolean }
export interface ClientBrandingPublic {
  enabled: boolean; client_name?: string; short_name?: string; primary_color?: string; accent_color?: string;
  font_family?: ClientFontFamily; default_theme?: ClientDefaultTheme;
  show_on_login?: boolean; show_in_app?: boolean; show_in_reports?: boolean; show_in_emails?: boolean;
  footer_text?: string; support_email?: string; website?: string;
  logo?: { version: number; mime: string } | null; version: number;
}
export type ClientBrandingInput = Omit<ClientBranding, 'logo' | 'updated_at' | 'updated_by' | 'version'>;
export type ClientTrialInput = Omit<ClientTrial, 'ends_at' | 'days_remaining' | 'status' | 'updated_at' | 'updated_by' | 'version'>;


export const SYSTEM_FOOTER_LINK_KEYS = ['terms', 'privacy', 'security', 'support', 'documentation', 'status', 'cookies', 'do_not_share'] as const;
export type SystemFooterLinkKey = (typeof SYSTEM_FOOTER_LINK_KEYS)[number];
export interface SystemFooterLink { visible: boolean; url: string; title_en: string; title_ar: string; body_en: string; body_ar: string }
export interface SystemFooter {
  identifier: SystemIdentifier; year: number; system_version: string;
  responsible_entity_en: string; responsible_entity_ar: string;
  contact_email: string; contact_url: string;
  jurisdiction_en: string; jurisdiction_ar: string; effective_date: string;
  show_on_login: boolean; show_in_settings: boolean; show_in_reports: boolean;
  links: Partial<Record<SystemFooterLinkKey, SystemFooterLink>>;
  updated_at?: string | null;
  updated_by?: { id: string; display_name: string; employee_id: string | null } | null;
  can_edit?: boolean; version: number;
}
export type SystemFooterInput = Omit<SystemFooter, 'identifier' | 'year' | 'system_version' | 'updated_at' | 'updated_by' | 'can_edit' | 'version' | 'links'> & {
  links: Record<SystemFooterLinkKey, SystemFooterLink>;
};

export const useClientSetup = (enabled = true) => useQuery({ queryKey: ['client-setup'], queryFn: () => api.get<ClientSetup>('/settings/client-setup'), enabled });
export const useClientBrandingPublic = (enabled = true) => useQuery({ queryKey: ['client-branding-public'], queryFn: () => api.get<ClientBrandingPublic>('/ui/public/client-branding'), staleTime: 30_000, retry: 1, enabled });
export const useClientTrialStatus = () => useQuery({ queryKey: ['client-trial-status'], queryFn: () => api.get<ClientTrial>('/settings/client-setup/trial/status'), staleTime: 60_000, retry: 1 });

export const useSetClientBranding = () => {
  const qc = useQueryClient();
  return useMutation<ClientSetup, ApiError, { version: number; body: ClientBrandingInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/client-setup/branding', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['client-setup'] }); void qc.invalidateQueries({ queryKey: ['client-branding-public'] }); },
  });
};
export const useSetClientTrial = () => {
  const qc = useQueryClient();
  return useMutation<ClientSetup, ApiError, { version: number; body: ClientTrialInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/client-setup/trial', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['client-setup'] }); void qc.invalidateQueries({ queryKey: ['client-trial-status'] }); },
  });
};

export const useSystemFooter = (enabled = true) => useQuery({ queryKey: ['system-footer-settings'], queryFn: () => api.get<SystemFooter>('/settings/client-setup/footer'), enabled });
export const useSystemFooterPublic = (enabled = true) => useQuery({ queryKey: ['system-footer-public'], queryFn: () => api.get<SystemFooter>('/ui/public/system-footer'), staleTime: 30_000, retry: 1, enabled });
export const useSetSystemFooter = () => {
  const qc = useQueryClient();
  return useMutation<SystemFooter, ApiError, { version: number; body: SystemFooterInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/client-setup/footer', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['system-footer-settings'] }); void qc.invalidateQueries({ queryKey: ['system-footer-public'] }); },
  });
};
