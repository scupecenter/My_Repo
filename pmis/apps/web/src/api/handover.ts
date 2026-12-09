import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { HandoverAutogen, HandoverAutogenRule, HandoverPackage } from './types';

/** Handover package auto-generation (migration 3621, contract 0.15.3621). OFF by default; only approved Library form templates generate. */
export const useHandoverAutogen = () => useQuery({ queryKey: ['handover-autogen'], queryFn: () => api.get<HandoverAutogen>('/settings/handover-autogen') });
export function useSetHandoverAutogen() {
  const qc = useQueryClient();
  return useMutation<HandoverAutogen, ApiError, { version: number; enabled: boolean; rules: HandoverAutogenRule[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/handover-autogen', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['handover-autogen'] }),
  });
}
export const useHandoverPackage = (siteId: string | null) =>
  useQuery({ queryKey: ['handover-package', siteId], enabled: !!siteId, queryFn: () => api.get<HandoverPackage>(`/library/handover/${siteId}`) });
export function useEditGeneratedDoc() {
  const qc = useQueryClient();
  return useMutation<{ id: string; number: string; edit_count: number; sha256: string }, ApiError, { id: string; html: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.put(`/library/generated/${id}/edit`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['handover-package'] }); void qc.invalidateQueries({ queryKey: ['library-archive'] }); },
  });
}
