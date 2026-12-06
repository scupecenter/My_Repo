import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, API_BASE } from './client';

/** PM-1 (contract 0.15.2400): plan sheets, snag pins and simple markups. All endpoints answer 422 `feature_disabled` while the ui.features plan_markup section is off. */
export interface PlanSheetListItem { id: string; title: string; page_count: number; mime_type: string; ext: string; size_bytes: number; created_at: string; pin_count: number; markup_count: number }
export interface PlanSheet { id: string; site_id: string; title: string; page_count: number; mime_type: string; ext: string; size_bytes: number; created_at: string }
export interface PlanPin { id: string; snag_id: string; snag_title: string; snag_status: string; snag_severity: string; page_no: number; x: number; y: number; note: string | null; created_at: string }
export interface PlanMarkup { id: string; page_no: number; kind: 'freehand' | 'arrow' | 'rect' | 'ellipse'; points: { x: number; y: number }[]; color: string; created_at: string }
export interface PlanSheetDetail { sheet: PlanSheet; pins: PlanPin[]; markups: PlanMarkup[] }
export interface SiteSnag { id: string; title: string; status?: string; state?: string; severity: string }

const KEY = 'plans';
export const usePlanSheets = (siteId: string | undefined) =>
  useQuery({ queryKey: [KEY, 'site', siteId], queryFn: () => api.get<{ items: PlanSheetListItem[] }>(`/sites/${siteId}/plans`), enabled: !!siteId });
export const usePlanSheet = (sheetId: string | undefined) =>
  useQuery({ queryKey: [KEY, 'sheet', sheetId], queryFn: () => api.get<PlanSheetDetail>(`/plans/${sheetId}`), enabled: !!sheetId });
export const useSiteSnags = (siteId: string | undefined) =>
  useQuery({ queryKey: [KEY, 'snags', siteId], queryFn: () => api.get<{ items: SiteSnag[] }>(`/sites/${siteId}/snags`), enabled: !!siteId });

export const useCreatePlanSheet = (siteId: string) => {
  const qc = useQueryClient();
  return useMutation<{ id: string }, Error, { file: File; title: string; pageCount: number }>({
    mutationFn: ({ file, title, pageCount }) => {
      const form = new FormData();
      form.append('file', file);
      form.append('title', title);
      form.append('page_count', String(pageCount));
      return api.post(`/sites/${siteId}/plans`, { body: form });
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: [KEY, 'site', siteId] }); },
  });
};
export const useArchivePlanSheet = (siteId: string) => {
  const qc = useQueryClient();
  return useMutation<unknown, Error, { sheetId: string; reason: string }>({
    mutationFn: ({ sheetId, reason }) => api.del(`/plans/${sheetId}`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: [KEY, 'site', siteId] }); },
  });
};

type SheetWrite = { sheetId: string };
export const useSetPin = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string }, Error, SheetWrite & { snag_id: string; x: number; y: number; page_no: number; note?: string; reason: string }>({
    mutationFn: ({ sheetId, ...body }) => api.post(`/plans/${sheetId}/pins`, { body }),
    onSettled: (_d, _e, v) => { void qc.invalidateQueries({ queryKey: [KEY, 'sheet', v.sheetId] }); },
  });
};
export const useMovePin = () => {
  const qc = useQueryClient();
  return useMutation<unknown, Error, { pinId: string; sheetId: string; x: number; y: number; page_no: number; reason: string }>({
    mutationFn: ({ pinId, sheetId: _s, ...body }) => api.patch(`/pins/${pinId}`, { body }),
    onSettled: (_d, _e, v) => { void qc.invalidateQueries({ queryKey: [KEY, 'sheet', v.sheetId] }); },
  });
};
export const useRemovePin = () => {
  const qc = useQueryClient();
  return useMutation<unknown, Error, { pinId: string; sheetId: string; reason: string }>({
    mutationFn: ({ pinId, sheetId: _s, reason }) => api.del(`/pins/${pinId}`, { body: { reason } }),
    onSettled: (_d, _e, v) => { void qc.invalidateQueries({ queryKey: [KEY, 'sheet', v.sheetId] }); },
  });
};
export const useAddMarkup = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string }, Error, SheetWrite & { kind: PlanMarkup['kind']; points: { x: number; y: number }[]; color?: string; page_no: number; reason: string }>({
    mutationFn: ({ sheetId, ...body }) => api.post(`/plans/${sheetId}/markups`, { body }),
    onSettled: (_d, _e, v) => { void qc.invalidateQueries({ queryKey: [KEY, 'sheet', v.sheetId] }); },
  });
};
export const useRemoveMarkup = () => {
  const qc = useQueryClient();
  return useMutation<unknown, Error, { markupId: string; sheetId: string; reason: string }>({
    mutationFn: ({ markupId, sheetId: _s, reason }) => api.del(`/markups/${markupId}`, { body: { reason } }),
    onSettled: (_d, _e, v) => { void qc.invalidateQueries({ queryKey: [KEY, 'sheet', v.sheetId] }); },
  });
};
/** The plan file URL for the viewer (region-checked inline response). */
export const planFileUrl = (sheetId: string) => `${API_BASE}/plans/${sheetId}/file`;
