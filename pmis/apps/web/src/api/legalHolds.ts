import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Item 19 (contract 0.15.1370, migration 1370): legal holds on a document file or a site. System Admin or an all-regions delegate of document_types edit. */
export interface LegalHold {
  id: string;
  scope: 'file' | 'site';
  status: 'active' | 'released';
  file_id: string | null;
  file_name: string | null;
  doc_code: string | null;
  site_id: string | null;
  site_code: string | null;
  region_id: number | null;
  reason: string;
  placed_by: { name?: string; display_name?: string; email?: string } | null;
  placed_at: string;
  release_reason: string | null;
  released_by: { name?: string; display_name?: string; email?: string } | null;
  released_at: string | null;
}

export type LegalHoldStatus = 'active' | 'released' | 'all';

export const useLegalHolds = (status: LegalHoldStatus) =>
  useQuery({ queryKey: ['legal-holds', status], retry: false, queryFn: () => api.get<{ items: LegalHold[] }>(`/legal-holds?status=${status}`).then((r) => r.items) });

export function useLegalHoldOps() {
  const qc = useQueryClient();
  const done = () => { void qc.invalidateQueries({ queryKey: ['legal-holds'] }); };
  const place = useMutation<LegalHold, ApiError, { scope: 'file' | 'site'; target_id: string; reason: string }>({
    mutationFn: (body) => api.post('/legal-holds', { body }),
    onSuccess: done,
  });
  const release = useMutation<LegalHold, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/legal-holds/${id}/release`, { body: { reason } }),
    onSuccess: done,
  });
  return { place, release };
}
