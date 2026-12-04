import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { StockMovement } from './types';

/** The four site documents the Warehouse screen can create: a delivery note (DN) or a return note (RN) for CW or TE. PL, OPEN and ADJ have no site and are made elsewhere. */
export const SITE_DOC_TYPES = ['te_dn', 'cw_dn', 'te_rn', 'cw_rn'] as const;
export type SiteDocType = (typeof SITE_DOC_TYPES)[number];

/** Body of the existing POST /warehouse/movements (contract 0.4.8): the document waits for the normal L2 approval and changes no stock until it is posted. */
export type NewMovementBody = {
  record_type: SiteDocType;
  site_id: string;
  doc_date?: string;
  remark?: string;
  lines: { item_id: string; qty: number }[];
};

export function useCreateMovement() {
  const qc = useQueryClient();
  return useMutation<StockMovement, ApiError, NewMovementBody>({
    mutationFn: (body) => api.post<StockMovement>('/warehouse/movements', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); },
  });
}
