import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Q294 (migration 0880): warn or block a Suspended or Blacklisted company on new orders. */
export interface CompanyStatusPolicy { status_block: 'warn' | 'block'; version: number; can_edit: boolean; updated_at: string }

export const useCompanyStatusPolicy = () =>
  useQuery({ queryKey: ['companyStatusPolicy'], retry: false, queryFn: () => api.get<CompanyStatusPolicy>('/settings/company-status-policy') });
export const useSetCompanyStatusPolicy = () => {
  const qc = useQueryClient();
  return useMutation<CompanyStatusPolicy, ApiError, { version: number; body: { status_block: 'warn' | 'block'; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/company-status-policy', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['companyStatusPolicy'] }); void qc.invalidateQueries({ queryKey: ['contractor-companies'] }); },
  });
};
