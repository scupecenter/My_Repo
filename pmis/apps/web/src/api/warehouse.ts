import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { AsBuiltItem, LotLevel, Page, SiteDispatch, StockLevel, StockMovement, WarehouseConfigGaps, WarehouseItem } from './types';

type Row = { id: string; version: number };
type List<T> = { items: T[] };
type Snap = { rollback: () => void };

export const useWhItems = (f: { q: string; include_inactive: boolean }, enabled = true) =>
  useQuery({ queryKey: ['wh-items', f], enabled, queryFn: () => api.get<Page<WarehouseItem>>('/warehouse/items', { query: { ...f, limit: 200 } }) });
export const useStock = (q: string) => useQuery({ queryKey: ['wh-stock', q], queryFn: () => api.get<Page<StockLevel>>('/warehouse/stock', { query: { q, limit: 200 } }) });
/** 0.15.3822: the stock per lot, oldest expiry first. `enabled` is false while the option is off (then nothing is listed and the screen shows nothing about lots). */
export const useStockLots = (itemId?: string) => useQuery({ queryKey: ['wh-lots', itemId ?? ''], queryFn: () => api.get<{ enabled: boolean; items: LotLevel[] }>('/warehouse/stock/lots', { query: { item_id: itemId } }) });
/** 0.15.3822: a receipt (PL or OPEN) through the existing POST /warehouse/movements; it waits for the normal approval and posts on the final one. A line may carry lots while the lots option is on. */
type ReceiptLot = { lot_no: string; expiry_date?: string | null; qty: number };
type ReceiptLine = { item_id: string; qty: number; lots?: ReceiptLot[] };
export type ReceiptBody = { record_type: 'pl' | 'open'; doc_no?: string; lines: ReceiptLine[] };
export function useReceive() {
  const qc = useQueryClient();
  return useMutation<StockMovement, ApiError, ReceiptBody>({
    mutationFn: (body) => api.post<StockMovement>('/warehouse/movements', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); void qc.invalidateQueries({ queryKey: ['wh-lots'] }); },
  });
}
export const useMovements = (status: string, filter?: string) =>
  useQuery({ queryKey: ['wh-movements', status, filter ?? ''], queryFn: () => api.get<Page<StockMovement>>('/warehouse/movements', { query: { status, filter: filter || undefined, limit: 200 } }) });
/** GET /warehouse/materials-flow (contract 0.15.1067): BOQ, received, issued, returned, installed per item, read only. */
import type { components } from './schema';
export type MaterialsFlow = components['schemas']['MaterialsFlow'];
export const useMaterialsFlow = () => useQuery({ queryKey: ['wh-materials-flow'], staleTime: 15_000, queryFn: () => api.get<MaterialsFlow | null>('/warehouse/materials-flow') });
// Migration 0053 (P7): the TE dispatch of the sites (D6) and the owner data still missing (Q107).
export const useDispatchList = (need_status: string) =>
  useQuery({ queryKey: ['wh-dispatch', need_status], queryFn: () => api.get<Page<SiteDispatch>>('/warehouse/dispatch-status', { query: { ...(need_status ? { need_status } : {}), limit: 200 } }) });
export const useSiteDispatch = (siteId: string) =>
  useQuery({ queryKey: ['wh-dispatch-site', siteId], enabled: !!siteId, retry: false, queryFn: () => api.get<SiteDispatch>(`/warehouse/dispatch-status/${siteId}`) });
/** Q270 (contract 0.13.1): takes quarantined stock out again; the document waits for L2 like every warehouse document. */
export type QuarantineExitBody = { exit_kind: 'repaired' | 'written_off' | 'returned_to_supplier'; reason: string; lines: { item_id: string; qty: number; serials?: string[] }[] };
export function useQuarantineExit() {
  const qc = useQueryClient();
  return useMutation<StockMovement, ApiError, QuarantineExitBody>({
    mutationFn: (body) => api.post<StockMovement>('/warehouse/quarantine-exits', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); },
  });
}
/** A reversal of a posted DN or RN: a new document of the counterpart type with the same lines, through the existing POST /warehouse/movements; it waits for the normal approval. */
export type ReversalBody = { record_type: 'te_dn' | 'cw_dn' | 'te_rn' | 'cw_rn'; site_id: string; reason: string; remark: string; lines: { item_id: string; qty: number }[] };
export function useReverseMovement() {
  const qc = useQueryClient();
  return useMutation<StockMovement, ApiError, ReversalBody>({
    mutationFn: (body) => api.post<StockMovement>('/warehouse/movements', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); },
  });
}
export const useConfigGaps = () => useQuery({ queryKey: ['wh-gaps'], queryFn: () => api.get<WarehouseConfigGaps>('/warehouse/config-gaps') });
/** D58: the WL vendor of each region (the Setting tblRegionVendor) and its save; the gaps list refreshes with it. */
export type RegionVendor = { region_id: number; region_name: string; wl_vendor: string | null; version: number };
export const useRegionVendors = (enabled = true) => useQuery({ queryKey: ['wh-region-vendors'], enabled, queryFn: () => api.get<List<RegionVendor>>('/warehouse/region-vendors') });
export function useSaveRegionVendor() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { region_id: number; version: number; wl_vendor: string | null; reason: string }>({
    mutationFn: ({ region_id, version, wl_vendor, reason }) => api.put(`/warehouse/region-vendors/${region_id}`, { body: { wl_vendor, reason }, ...(version > 0 ? { version } : {}) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-region-vendors'] }); void qc.invalidateQueries({ queryKey: ['wh-gaps'] }); },
  });
}
export const useAsBuiltItems = (f: { section: string; include_inactive: boolean }) =>
  useQuery({ queryKey: ['asbuilt-items', f], queryFn: () => api.get<List<AsBuiltItem>>('/as-built/items', { query: f }) });

/** Create (no `item`) or edit/deactivate (`item`) an admin-list row. The edit shows in the list at once and goes back if the server refuses. */
export function useSaveItem<T extends Row>(base: string, key: string) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, { item?: T; body: Record<string, unknown> }, Snap | undefined>({
    mutationFn: ({ item, body }) => (item ? api.patch<T>(`${base}/${item.id}`, { version: item.version, body }) : api.post<T>(base, { body })),
    onMutate: async ({ item, body }) => {
      if (!item) return undefined;
      await qc.cancelQueries({ queryKey: [key] });
      const snaps = qc.getQueriesData<List<T>>({ queryKey: [key] });
      const { reason: _r, ...rest } = body; void _r;
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, { ...d, items: d.items.map((x) => (x.id === item.id ? { ...x, ...rest } : x)) }));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => void qc.invalidateQueries({ queryKey: [key] }),
  });
}

/** 0160: a real delete of an item with no data (the server refuses with 409 item_in_use when anything points to it). */
export function useDeleteItem() {
  const qc = useQueryClient();
  return useMutation<{ id: string; deleted: boolean }, ApiError, { item: Row & { version: number }; reason: string }>({
    mutationFn: ({ item, reason }) => api.del<{ id: string; deleted: boolean }>(`/warehouse/items/${item.id}`, { version: item.version, query: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-items'] }); void qc.invalidateQueries({ queryKey: ['wh-stock'] }); },
  });
}

/** 0.15.851 (N-101): the material gate log and the demand of the plan. */
export type GateLogEntry = { id: string; movement_id: string; direction: 'in' | 'out'; site_id: string; region_id: number; vehicle: string | null; driver: string | null; note: string | null; passed_at: string; record_type?: string; doc_no?: string | null; site_code?: string };
export type DemandGroup = { need_unit: string; need_group: string; item: { item_id: string; item_code: string; item_name: string } | null; needed: number; short: number; sites: number; pending: boolean };
export const useGateLog = (siteId: string) =>
  useQuery({ queryKey: ['wh-gate-log', siteId], queryFn: () => api.get<Page<GateLogEntry>>('/warehouse/gate-log', { query: { ...(siteId ? { site_id: siteId } : {}), limit: 100 } }) });
export const useAddGateLog = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (body: { movement_id: string; direction: 'in' | 'out'; vehicle?: string; driver?: string; note?: string }) => api.post<GateLogEntry>('/warehouse/gate-log', { body }), onSuccess: () => qc.invalidateQueries({ queryKey: ['wh-gate-log'] }) });
};
export const useWhDemand = (days: number) =>
  useQuery({ queryKey: ['wh-demand', days], queryFn: () => api.get<{ days: number; planned_sites: number; items: DemandGroup[] }>('/warehouse/demand', { query: { days } }) });

/** RG-ASB (migration 2912): where the CW PAC form takes its quantities (as_built or net), and its save. */
export type PacSettings = { qty_source: 'as_built' | 'net'; version: number };
export const usePacSettings = () => useQuery({ queryKey: ['wh-pac-settings'], queryFn: () => api.get<PacSettings>('/warehouse/pac-settings') });
export function useSavePacSettings() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { qty_source: 'as_built' | 'net'; version: number; reason: string }>({
    mutationFn: ({ qty_source, version, reason }) => api.put('/warehouse/pac-settings', { body: { qty_source, reason }, ...(version > 0 ? { version } : {}) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-pac-settings'] }); },
  });
}

/** A new Warehouse document by hand (POST /warehouse/movements): the server checks the type, the site, the quantities and who may create; it waits for the normal approval. */
export type MovementType = 'te_dn' | 'cw_dn' | 'te_rn' | 'cw_rn' | 'pl' | 'open' | 'adj';
export type NewMovementBody = {
  record_type: MovementType; site_id?: string; doc_no?: string; doc_date?: string; condition?: 'Good' | 'Faulty' | 'Damaged';
  reason?: string; remark?: string; procurement_order_id?: string;
  lines: { item_id: string; qty: number; qty_approved?: number; condition?: 'Good' | 'Faulty' | 'Damaged'; serials?: string[] }[];
};
export function useCreateMovement() {
  const qc = useQueryClient();
  return useMutation<StockMovement, ApiError, NewMovementBody>({
    mutationFn: (body) => api.post<StockMovement>('/warehouse/movements', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); },
  });
}

/** 999730: contractual spare parts and material reconciliation in the one Warehouse. */
type SpareAllocation = {
  id: string; item_id: string; item_code: string; item_name: string;
  part_number: string | null; criticality: string | null; unit: string | null;
  contract_id: string | null; site_id: string | null; project_id: string | null;
  discipline: string; owning_unit: 'DELIVERY' | 'OM';
  allocated_qty: number; reserved_qty: number; consumed_qty: number;
  returned_qty: number; damaged_qty: number; remaining_qty: number;
  available_qty: number; low_stock: boolean; status: string; version: number;
};
type SpareAllocations = { enabled: boolean; items: SpareAllocation[]; total: number };
type MaterialReconciliationRow = {
  item_id: string; item_code: string; name: string; name_ar: string | null;
  unit: string | null; is_spare: boolean; boq_qty: number; ordered_qty: number;
  received_qty: number; issued_qty: number; returned_qty: number;
  installed_qty: number; consumed_qty: number; damaged_qty: number;
  on_hand_qty: number; spare_allocated_qty: number; spare_remaining_qty: number;
  variance_qty: number; flags: string[];
};
type MaterialReconciliation = {
  enabled: boolean; id?: string; status?: string;
  rows: MaterialReconciliationRow[];
  totals: Record<string, number>;
};
export type SpareSettings = {
  enabled: boolean; require_contract: boolean; require_site: boolean;
  low_stock_alert: boolean; version: number;
};
export const useSpareSettings = () =>
  useQuery({ queryKey: ['wh-spare-settings'], queryFn: () => api.get<SpareSettings>('/warehouse/spare-parts/settings') });
export function useSaveSpareSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: SpareSettings & { reason: string }) =>
      api.put('/warehouse/spare-parts/settings', {
        version: v.version,
        body: { enabled: v.enabled, require_contract: v.require_contract,
          require_site: v.require_site, low_stock_alert: v.low_stock_alert, reason: v.reason },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wh-spare-settings'] });
      void qc.invalidateQueries({ queryKey: ['wh-spare-allocations'] });
    },
  });
}
export const useSpareAllocations = () =>
  useQuery({ queryKey: ['wh-spare-allocations'], queryFn: () => api.get<SpareAllocations>('/warehouse/spare-parts/allocations') });
export const useMaterialReconciliation = () =>
  useQuery({ queryKey: ['wh-material-reconciliation'], queryFn: () => api.get<MaterialReconciliation>('/warehouse/material-reconciliation', { query: { spare_only: true } }) });
export function useTransferSpareCustody() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: SpareAllocation) => api.post(`/warehouse/spare-parts/allocations/${a.id}/transfer-custody`, {
      version: a.version,
      body: {
        to_unit: a.owning_unit === 'DELIVERY' ? 'OM' : 'DELIVERY',
        qty: a.available_qty,
        trigger_type: 'HOTO',
        reference: 'Warehouse screen HOTO',
        reason: 'Transfer spare custody from Warehouse screen',
      },
    }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wh-spare-allocations'] });
      void qc.invalidateQueries({ queryKey: ['wh-material-reconciliation'] });
    },
  });
}
export function useFinalizeMaterialReconciliation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<MaterialReconciliation>('/warehouse/material-reconciliation/finalize', {
      body: { spare_only: true, reason: 'Finalize spare material reconciliation from Warehouse screen' },
    }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['wh-material-reconciliation'] }),
  });
}
