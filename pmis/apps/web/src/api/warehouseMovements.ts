import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { StockMovement } from './types';

/** The four site documents (a delivery note DN or a return note RN, for CW or TE) carry a site; PL, OPEN and ADJ have none. All seven go through the same POST /warehouse/movements. */
export const SITE_DOC_TYPES = ['te_dn', 'cw_dn', 'te_rn', 'cw_rn'] as const;
export type SiteDocType = (typeof SITE_DOC_TYPES)[number];
export const MOVEMENT_TYPES = ['te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj'] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];
export const isSiteDoc = (t: MovementType): t is SiteDocType => (SITE_DOC_TYPES as readonly string[]).includes(t);
export type Cond = '' | 'Good' | 'Faulty' | 'Damaged';

/** Body of the existing POST /warehouse/movements (contract 0.4.8): the document waits for the normal L2 approval and changes no stock until it is posted. The server checks the rest (stock, serials, who may create). */
export type NewMovementBody = {
  record_type: MovementType;
  site_id?: string;
  doc_no?: string;
  doc_date?: string;
  condition?: 'Good' | 'Faulty' | 'Damaged';
  remark?: string;
  procurement_order_id?: string;
  reason?: string;
  lines: { item_id: string; qty: number; qty_approved?: number; condition?: 'Good' | 'Faulty' | 'Damaged'; serials?: string[] }[];
};
export type MovementLine = { key: number; item_id: string; qty: string; approved: string; condition: Cond; serials: string };
export type MovementHead = { doc_no: string; doc_date: string; condition: Cond; remark: string; po: string; reason: string };

/** What the screen sends: a site only for DN and RN, empty fields left out, a line without an item and quantity dropped, serial numbers one per line. */
export function buildMovementBody(type: MovementType, site: string | null, f: MovementHead, lines: MovementLine[]): NewMovementBody {
  return {
    record_type: type,
    ...(isSiteDoc(type) && site ? { site_id: site } : {}),
    ...(f.doc_no.trim() ? { doc_no: f.doc_no.trim() } : {}),
    ...(f.doc_date ? { doc_date: f.doc_date } : {}),
    ...(f.condition ? { condition: f.condition } : {}),
    ...(f.remark.trim() ? { remark: f.remark.trim() } : {}),
    ...(f.po.trim() ? { procurement_order_id: f.po.trim() } : {}),
    ...((type === 'adj' || type === 'open') && f.reason.trim() ? { reason: f.reason.trim() } : {}),
    lines: lines.filter((l) => l.item_id && l.qty.trim() !== '').map((l) => {
      const serials = l.serials.split('\n').map((x) => x.trim()).filter(Boolean);
      return { item_id: l.item_id, qty: Number(l.qty), ...(l.approved.trim() ? { qty_approved: Number(l.approved) } : {}), ...(l.condition ? { condition: l.condition } : {}), ...(serials.length ? { serials } : {}) };
    }),
  };
}

export function useCreateMovement() {
  const qc = useQueryClient();
  return useMutation<StockMovement, ApiError, NewMovementBody>({
    mutationFn: (body) => api.post<StockMovement>('/warehouse/movements', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); },
  });
}
