import { useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useCursorList } from './cursorList';
import { api, type ApiError } from './client';
import type { AsBuiltItem, Page, SiteDispatch, StockLevel, StockMovement, WarehouseConfigGaps, WarehouseItem } from './types';

type Row = { id: string; version: number };
type List<T> = { items: T[] };
type Snap = { rollback: () => void };

// The warehouse lists read in pages of 200 (keyset cursor); the tables get a Load more control.
export const useWhItems = (f: { q: string; include_inactive: boolean }, enabled = true) =>
  useCursorList<WarehouseItem>(['wh-items', f], '/warehouse/items', { ...f }, { enabled });
export const useStock = (q: string) => useCursorList<StockLevel>(['wh-stock', q], '/warehouse/stock', { q });
export const useMovements = (status: string, filter?: string) =>
  useCursorList<StockMovement>(['wh-movements', status, filter ?? ''], '/warehouse/movements', { status, filter: filter || undefined });
/** GET /warehouse/materials-flow (contract 0.15.1067): BOQ, received, issued, returned, installed per item, read only. */
import type { components } from './schema';
export type MaterialsFlow = components['schemas']['MaterialsFlow'];
export const useMaterialsFlow = () => useQuery({ queryKey: ['wh-materials-flow'], staleTime: 15_000, queryFn: () => api.get<MaterialsFlow | null>('/warehouse/materials-flow') });
// Migration 0053 (P7): the TE dispatch of the sites (D6) and the owner data still missing (Q107).
export const useDispatchList = (need_status: string) =>
  useCursorList<SiteDispatch>(['wh-dispatch', need_status], '/warehouse/dispatch-status', { ...(need_status ? { need_status } : {}) });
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
export type RegionVendor = { region_id: number; region_name: string; wl_vendor: 'Cambium' | 'Intracom' | null; version: number };
export const useRegionVendors = (enabled = true) => useQuery({ queryKey: ['wh-region-vendors'], enabled, queryFn: () => api.get<List<RegionVendor>>('/warehouse/region-vendors') });
export function useSaveRegionVendor() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { region_id: number; version: number; wl_vendor: 'Cambium' | 'Intracom' | null; reason: string }>({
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
      const snaps = qc.getQueriesData<List<T> | InfiniteData<List<T>>>({ queryKey: [key] });
      const { reason: _r, ...rest } = body; void _r;
      const up = (items: T[]) => items.map((x) => (x.id === item.id ? { ...x, ...rest } : x));
      // paged list (InfiniteData) or a plain one: patch the item in every cached page, or in the plain list
      snaps.forEach(([k, d]) => {
        if (!d) return;
        if ('pages' in d) qc.setQueryData(k, { ...d, pages: d.pages.map((pg) => ({ ...pg, items: up(pg.items) })) });
        else qc.setQueryData(k, { ...d, items: up(d.items) });
      });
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
