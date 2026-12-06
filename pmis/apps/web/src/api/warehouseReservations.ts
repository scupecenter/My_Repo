import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1542 (migration 1542): WH-10, site reservations ahead of issue. */
export interface UiWhReservations { enabled: boolean; default_days: number }
/** The look before anything is saved (the seed of migration 1542): off. */
export const WH_RESERVATIONS_SEED: UiWhReservations = { enabled: false, default_days: 14 };
export function useWhReservationsSetting(): UiWhReservations {
  const d = (useUiFeatures() as unknown as { wh_reservations?: Partial<UiWhReservations> }).wh_reservations;
  return { ...WH_RESERVATIONS_SEED, ...d };
}

export type WhReservation = {
  id: string; item_id: string; item_code?: string; item_name?: string; site_id: string; site_code?: string | null; qty: number; qty_fulfilled: number;
  needed_on?: string | null; expires_on?: string | null; status: 'active' | 'expired' | 'released' | 'fulfilled'; note?: string | null; release_reason?: string | null; created_at?: string;
};

export const useWhReservations = (status: string, enabled = true) =>
  useQuery({ queryKey: ['wh-reservations', status], enabled, queryFn: () => api.get<{ items: WhReservation[] }>('/warehouse/reservations', { query: status ? { status } : {} }) });
export function useCreateWhReservation() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { site_id: string; item_id: string; qty: number; needed_on: string | null; expires_on: string | null; note: string | null }>({
    mutationFn: (body) => api.post('/warehouse/reservations', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-reservations'] }); void qc.invalidateQueries({ queryKey: ['wh-stock'] }); },
  });
}
export function useReleaseWhReservation() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/warehouse/reservations/${id}/release`, { body: { reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-reservations'] }); },
  });
}
