import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.803 (migration 0821, extra item 6): merge a duplicate site into the site that stays (Settings > Data). */
export type SiteMergeSite = { id: string; site_code: string; name: string; region_id: number };
export type SiteMergePreview = {
  ok: boolean; keep?: SiteMergeSite; duplicate?: SiteMergeSite;
  moves?: { table: string; rows: number }[]; stays?: { table: string; rows: number }[]; conflicts: { code: string; table?: string; rows?: number }[];
};
export type SiteMergeResult = { ok: boolean; keep: SiteMergeSite; duplicate: SiteMergeSite; moved: { table: string; rows: number }[]; stays: { table: string; rows: number }[] };

export const useSiteMergePreview = (keep: string, duplicate: string) =>
  useQuery({ queryKey: ['site-merge', keep, duplicate], enabled: !!keep && !!duplicate,
    queryFn: () => api.get<SiteMergePreview>('/settings/site-merge/preview', { query: { keep, duplicate } }) });
export const useSiteMerge = () => {
  const qc = useQueryClient();
  return useMutation<SiteMergeResult, ApiError, { keep: string; duplicate: string; reason: string }>({
    mutationFn: (body) => api.post('/settings/site-merge', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['site-merge'] }); void qc.invalidateQueries({ queryKey: ['sites'] }); },
  });
};
export const lookupSiteCodes = (ids: string[]) =>
  api.post<{ found: (SiteMergeSite & { href: string })[]; not_found: string[] }>('/search/site-ids', { body: { ids } });
