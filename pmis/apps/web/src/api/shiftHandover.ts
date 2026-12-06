import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type ShiftHandover = S['ShiftHandover'];
export type ShiftHandoverList = S['ShiftHandoverList'];

const key = (siteId: string) => ['shift-handovers', siteId] as const;

/** N-138: the shift handover log of a site: end-of-shift notes the next shift reads and confirms. */
export const useShiftHandovers = (siteId: string) =>
  useQuery({ queryKey: key(siteId), queryFn: () => api.get<ShiftHandoverList>(`/sites/${siteId}/shift-handovers`) });

export function useAddShiftHandover(siteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { shift_date?: string; shift_label: string; notes: string; submit?: boolean }) =>
      api.post<ShiftHandover>(`/sites/${siteId}/shift-handovers`, { body: b }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(siteId) }),
  });
}

export function useUpdateShiftHandover(siteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...b }: { id: string; shift_date?: string; shift_label: string; notes: string }) =>
      api.patch<ShiftHandover>(`/sites/${siteId}/shift-handovers/${id}`, { body: b }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(siteId) }),
  });
}

export function useSubmitShiftHandover(siteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<ShiftHandover>(`/sites/${siteId}/shift-handovers/${id}/submit`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(siteId) }),
  });
}

export function useConfirmShiftHandover(siteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<ShiftHandover>(`/sites/${siteId}/shift-handovers/${id}/confirm`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(siteId) }),
  });
}

export function useVoidShiftHandover(siteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/sites/${siteId}/shift-handovers/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(siteId) }),
  });
}
