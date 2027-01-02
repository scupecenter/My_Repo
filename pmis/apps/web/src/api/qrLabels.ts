import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import { hasForbiddenLabelField, thermalWidthMm } from '../../../../packages/contracts/src/shared/qr-labels.rules';

/** QR labels (Master item 178, migration 999685): off by default; the token grants nothing. */
export type QrEntityType = 'site' | 'warehouse_lot' | 'warehouse_serial' | 'tools_equipment' | 'vehicle' | 'as_built' | 'deliverables';
export type QrLabelSize = 'small' | 'medium' | 'large' | 'thermal_58' | 'thermal_80';
export type QrPrintFormat = 'sheet' | 'pdf' | 'thermal_58' | 'thermal_80';

export interface QrLabelsView {
  enabled: boolean;
  entities: QrEntityType[];
  label_size: QrLabelSize;
  include_name: boolean;
  allow_offline_scan_cache: boolean;
}
interface QrLabelsSettings extends QrLabelsView {
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string } | null;
}
export interface QrLabel {
  id: string;
  entity_type: QrEntityType;
  entity_id: string;
  code: string;
  name: string | null;
  name_ar: string | null;
  project_id: string | null;
  status: 'active' | 'revoked';
  generation: number;
  label_size: QrLabelSize;
  include_name: boolean;
  scan_path: string | null;
  target_path: string;
  created?: boolean;
}
interface QrResolveResult extends QrLabel {
  allow_offline_scan_cache: boolean;
  scan_count: number;
}

export const useQrLabelsView = () =>
  useQuery({ queryKey: ['qr-labels'], queryFn: () => api.get<QrLabelsView>('/qr-labels') });

export const useQrLabelsSettings = () =>
  useQuery({ queryKey: ['settings', 'qr-labels'], queryFn: () => api.get<QrLabelsSettings>('/settings/qr-labels') });

export const useSaveQrLabelsSettings = () => {
  const qc = useQueryClient();
  return useMutation<QrLabelsSettings, ApiError, { version: number; reason: string } & QrLabelsView>({
    mutationFn: ({ version, ...body }) => api.put('/settings/qr-labels', { body, version }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['settings', 'qr-labels'] });
      void qc.invalidateQueries({ queryKey: ['qr-labels'] });
    },
  });
};

export const ensureQrLabel = (entity_type: QrEntityType, entity_id: string) =>
  api.post<QrLabel>('/qr-labels/ensure', { body: { entity_type, entity_id } });

export const rotateQrLabel = (id: string, reason: string) =>
  api.post<QrLabel>(`/qr-labels/${id}/rotate`, { body: { reason } });

export const revokeQrLabel = (id: string, reason: string) =>
  api.post<QrLabel>(`/qr-labels/${id}/revoke`, { body: { reason } });

export const printQrLabels = async (items: { entity_type: QrEntityType; entity_id: string }[], format: QrPrintFormat) => {
  const r = await api.post<{ format: QrPrintFormat; label_size: QrLabelSize; include_name: boolean; items: QrLabel[] }>(
    '/qr-labels/print-batch', { body: { items, format } });
  if (r.items.some((item) => hasForbiddenLabelField(item as unknown as Record<string, unknown>))) {
    throw new ApiError(422, {
      type: 'about:blank', status: 422, code: 'validation_failed',
      title: 'QR label contains a forbidden field',
    });
  }
  return { ...r, thermal_width_mm: thermalWidthMm(format) };
};

export const resolveQrLabel = (token: string, project_id: string | null, source: 'web' | 'mobile' | 'offline' = 'web') =>
  api.post<QrResolveResult>('/qr-labels/resolve', { body: { token, project_id, source } });

export { scanTarget } from '../../../../packages/contracts/src/shared/qr-labels.rules';
