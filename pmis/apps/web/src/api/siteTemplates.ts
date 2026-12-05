import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** FT-20 (migration 8027): the site templates library. A template is a named set of new-site fields that pre-fill the empty fields of the New site form. */
export type SiteTemplate = { id: string; name: string; name_ar?: string | null; enabled: boolean; values: Record<string, string | number | boolean | null> };
export type SiteTemplates = { templates: SiteTemplate[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null };
/** The fields a template may carry (no identity, name, owner site, coordinates, address or date). */
export const SITE_TEMPLATE_FIELDS = ['region_id', 'cluster_code', 'delivery_scenario', 'site_scenario', 'site_type', 'project_phase', 'delivery_batch', 'cw_delivery_model', 'overall_status', 'sub_region',
  'scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber', 'scope_te_full', 'scope_te_ip_router_only'] as const;

export const useSiteTemplatesSetting = () => useQuery({ queryKey: ['siteTemplatesSetting'], queryFn: () => api.get<SiteTemplates>('/settings/site-templates') });
export function useSetSiteTemplates() {
  const qc = useQueryClient();
  return useMutation<SiteTemplates, ApiError, { version: number; body: { templates: SiteTemplate[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/site-templates', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['siteTemplatesSetting'] }); void qc.invalidateQueries({ queryKey: ['siteTemplates'] }); },
  });
}
/** The enabled templates, for the New site form. */
export const useSiteTemplates = () => useQuery({ queryKey: ['siteTemplates'], queryFn: () => api.get<{ items: SiteTemplate[] }>('/site-templates').then((r) => r.items) });
