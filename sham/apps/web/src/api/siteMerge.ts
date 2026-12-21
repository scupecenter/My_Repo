import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.823 (migration 0823, extra item 6): merge a duplicate site into the site that stays (Settings > Data). */
export type SiteMergeSite = { id: string; site_code: string; name: string; region_id: number };
export type SiteMergePreview = {
  ok: boolean; keep?: SiteMergeSite; duplicate?: SiteMergeSite;
  moves?: { table: string; rows: number }[]; stays?: { table: string; rows: number }[]; clashes?: SiteMergeClash[]; conflicts: { code: string; table?: string; rows?: number }[];
};
export type SiteMergeMethod = 'progress' | 'keep' | 'duplicate' | 'newest';
export type SiteMergeClash = {
  table: 'task_instances' | 'baseline_entries'; key: string; label: string; keep_state: string; duplicate_state: string; keep_progress: boolean; duplicate_progress: boolean;
  method: SiteMergeMethod; winner: 'keep' | 'duplicate' | null; needs_choice: boolean;
};
export type SiteMergeChoice = { table: SiteMergeClash['table']; key: string; choice: SiteMergeMethod };
export type SiteMergeResult = { ok: boolean; keep: SiteMergeSite; duplicate: SiteMergeSite; moved: { table: string; rows: number }[]; stays: { table: string; rows: number }[] };

export const useSiteMergePreview = (keep: string, duplicate: string, choices: SiteMergeChoice[] = []) => {
  const resolutions = choices.length ? JSON.stringify(choices) : undefined;
  return useQuery({ queryKey: ['site-merge', keep, duplicate, resolutions], enabled: !!keep && !!duplicate,
    queryFn: () => api.get<SiteMergePreview>('/settings/site-merge/preview', { query: { keep, duplicate, ...(resolutions ? { resolutions } : {}) } }) });
};
export const useSiteMerge = () => {
  const qc = useQueryClient();
  return useMutation<SiteMergeResult, ApiError, { keep: string; duplicate: string; reason: string; resolutions?: SiteMergeChoice[] }>({
    mutationFn: (body) => api.post('/settings/site-merge', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['site-merge'] }); void qc.invalidateQueries({ queryKey: ['sites'] }); },
  });
};
export const lookupSiteCodes = (ids: string[]) =>
  api.post<{ found: (SiteMergeSite & { href: string })[]; not_found: string[] }>('/search/site-ids', { body: { ids } });
