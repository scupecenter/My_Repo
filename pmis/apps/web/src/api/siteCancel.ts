import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { CancelImpact } from '@/components/SiteCancelImpact';

/** SC-1: the open work of a site that a Cancellation would leave behind. Display only; the endpoint lists the registers the caller may see. */
export type CancelImpactResponse = CancelImpact & { site_id: string; site_code: string; overall_status: string };
export const useCancelImpact = (siteId: string | null | undefined, enabled: boolean) =>
  useQuery({ queryKey: ['cancel-impact', siteId ?? ''], enabled: enabled && !!siteId, retry: false, queryFn: () => api.get<CancelImpactResponse>(`/sites/${siteId}/cancel-impact`) });

/** 409 duplicate_active_site: the ACTIVE site that holds the Site ID (the restore of a cancelled site, or a change to that code). */
export type ActiveSiteClash = { existing_id: string; existing_code: string; existing_name_en?: string; existing_name_ar?: string };
export function clashOf(e: unknown): ActiveSiteClash | null {
  if (!(e instanceof ApiError) || e.status !== 409 || e.code !== 'duplicate_active_site') return null;
  const x = e.problem as unknown as Partial<ActiveSiteClash>;
  return x.existing_code ? { existing_id: x.existing_id ?? '', existing_code: x.existing_code, existing_name_en: x.existing_name_en, existing_name_ar: x.existing_name_ar } : null;
}

/** Change Site ID (System Admin with the edit-Site-ID permission, step-up handled by the API client). If-Match is the site version. */
export function useChangeSiteCode(siteId: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { version: number; new_code: string; reason: string }>({
    mutationFn: ({ version, ...body }) => api.post(`/sites/${siteId}/change-code`, { version, body }),
    onSettled: () => { for (const k of ['site', 'sites', 'site-tasks', 'cancel-impact', 'my-work', 'approvals']) void qc.invalidateQueries({ queryKey: k === 'site' || k === 'site-tasks' ? [k, siteId] : [k] }); },
  });
}

/** The grant behind the Change Site ID path: a System Admin who also holds sites.edit_site_code / administer (seeded off). */
export const canChangeSiteCode = (me: { is_system_admin?: boolean; effective: { grants: readonly { module_key: string; action: string }[] } } | undefined) =>
  !!me?.is_system_admin && me.effective.grants.some((g) => g.module_key === 'sites.edit_site_code' && g.action === 'administer');

/** The site version (If-Match of change-code), read only when the dialog is about to open. */
export const useSiteVersion = (siteId: string | null | undefined, enabled: boolean) =>
  useQuery({ queryKey: ['site', siteId ?? ''], enabled: enabled && !!siteId, queryFn: () => api.get<{ version?: number; site_code?: string }>(`/sites/${siteId}`) });
