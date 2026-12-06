import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface SwitchStatus { key: string; description: string | null; on: boolean; badge_en: string; badge_ar: string; default: string }
export interface SettingCoverage { key: string; description: string | null; page_route: string | null; sql_only: boolean }
export interface BackendDoor { door: string; kind: 'api' | 'sql' | 'job'; ui_route: string | null; label_en: string; label_ar: string }
export interface SettingsCoverage {
  switches: { items: SwitchStatus[] };
  settings: { total: number; sql_only: number; items: SettingCoverage[] };
  backend: { total: number; without_ui: number; items: BackendDoor[] };
}
export interface BackendDoorInput { door: string; kind: BackendDoor['kind']; ui_route: string; label_en: string; label_ar: string; reason: string }

/** Report2 F5/F6/F7: switch badges, settings-page coverage and backend doors without UI (SQL doors #3420). */
export const useSettingsCoverage = () =>
  useQuery({ queryKey: ['settings-coverage'], retry: false, queryFn: () => api.get<SettingsCoverage>('/settings/coverage') });

export function useRegisterBackendDoor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BackendDoorInput) => api.post<{ backend: SettingsCoverage['backend'] }>('/settings/coverage/backend-doors', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings-coverage'] }),
  });
}
