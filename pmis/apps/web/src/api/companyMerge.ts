import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.1901 (migration 1901, extra item 6, companies part): merge a duplicate company into the one that stays (Settings > Data). */
export type CompanyMergeParty = { id: string; name: string; type: string };
export type CompanyMergeCount = { table: string; rows: number };
export type CompanyMergeClash = {
  table: 'company_contacts'; key: 'primary'; label: string; keep_row?: string; duplicate_row?: string;
  method: 'keep' | 'duplicate'; winner: 'keep' | 'duplicate'; needs_choice: boolean;
};
export type CompanyMergeChoice = { table: 'company_contacts'; key: 'primary'; choice: 'keep' | 'duplicate' };
export type CompanyMergePreview = {
  ok: boolean; keep?: CompanyMergeParty; duplicate?: CompanyMergeParty;
  moves?: CompanyMergeCount[]; stays?: CompanyMergeCount[]; clashes?: CompanyMergeClash[];
  conflicts: { code: string; table?: string; rows?: number; keep_type?: string; duplicate_type?: string }[];
};
export type CompanyMergeResult = { ok: boolean; keep: CompanyMergeParty; duplicate: CompanyMergeParty; moved: CompanyMergeCount[]; stays: CompanyMergeCount[] };

export const useCompanyMergePreview = (keep: string, duplicate: string, choices: CompanyMergeChoice[] = []) => {
  const resolutions = choices.length ? JSON.stringify(choices) : undefined;
  return useQuery({ queryKey: ['company-merge', keep, duplicate, resolutions], enabled: !!keep && !!duplicate,
    queryFn: () => api.get<CompanyMergePreview>('/settings/company-merge/preview', { query: { keep, duplicate, ...(resolutions ? { resolutions } : {}) } }) });
};
export const useCompanyMerge = () => {
  const qc = useQueryClient();
  return useMutation<CompanyMergeResult, ApiError, { keep: string; duplicate: string; reason: string; resolutions?: CompanyMergeChoice[] }>({
    mutationFn: (body) => api.post('/settings/company-merge', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['company-merge'] }); void qc.invalidateQueries({ queryKey: ['company'] }); },
  });
};
