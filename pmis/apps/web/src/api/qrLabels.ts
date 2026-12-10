import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ENG-5 (migration 1449, contract 0.15.1449): printable QR labels and scan-to-open. A draft: the switch is off by default. */
export type QrSize = 'small' | 'medium' | 'large';
export interface QrLabelsPublic { enabled: boolean; register_keys: string[]; warehouse_items: boolean; show_names: boolean; size: QrSize }
export interface QrLabelsSetting extends QrLabelsPublic { version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }

/** The switch and display choices, for any signed-in user. While it is off (or not loaded) the screens show nothing. */
export const useQrLabels = () => useQuery({ queryKey: ['qr-labels'], retry: false, staleTime: 60_000, queryFn: () => api.get<QrLabelsPublic>('/qr-labels') });
export const useQrLabelsSetting = () => useQuery({ queryKey: ['qr-labels-setting'], retry: false, queryFn: () => api.get<QrLabelsSetting>('/settings/qr-labels') });
export const useSetQrLabels = () => {
  const qc = useQueryClient();
  return useMutation<QrLabelsSetting, ApiError, { version: number; reason: string } & QrLabelsPublic>({
    mutationFn: ({ version, ...body }) => api.put('/settings/qr-labels', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['qr-labels-setting'] }); void qc.invalidateQueries({ queryKey: ['qr-labels'] }); },
  });
};
