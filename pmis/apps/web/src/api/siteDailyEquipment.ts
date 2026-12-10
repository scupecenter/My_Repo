import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

export type EquipmentInput = components['schemas']['SiteDailyEquipmentInput'];
export type EquipmentLine = components['schemas']['SiteDailyEquipmentLine'];
type Equipment = components['schemas']['SiteDailyEquipment'];
const path = (id: string) => `/registers/site_daily_reports/records/${id}/equipment`;
const equipmentKey = (id: string) => ['site-daily-equipment', id];

export function useDailyEquipment(id: string, version: number) {
  return useQuery({ queryKey: [...equipmentKey(id), version], queryFn: () => api.get<Equipment>(path(id)) });
}

export function useSaveDailyEquipment(id: string) {
  const qc = useQueryClient();
  return useMutation<Equipment, ApiError, { version: number; lines: EquipmentInput[] }>({
    mutationFn: ({ version, lines }) => api.put(path(id), { version, body: { lines } }),
    onSuccess: (saved) => {
      qc.setQueryData([...equipmentKey(id), saved.version], saved);
      return Promise.all([
        qc.invalidateQueries({ queryKey: ['register-record', 'site_daily_reports', id] }),
        qc.invalidateQueries({ queryKey: ['register-records', 'site_daily_reports'] }),
        qc.invalidateQueries({ queryKey: ['register-history', 'site_daily_reports', id] }),
      ]);
    },
  });
}
