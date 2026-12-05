import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** Contract 0.15.1391 (migration 1391): GET /settings/defaults, the shipped value of each saved setting and whether it was changed (read only, needs the Settings screen right). */
export interface SettingDefault { key: string; default: unknown; changed: boolean }
export const useSettingDefaults = (enabled = true) =>
  useQuery({ queryKey: ['settings-defaults'], enabled, staleTime: 60_000, retry: false, queryFn: () => api.get<{ items: SettingDefault[] }>('/settings/defaults').then((r) => r.items) });

/**
 * The shipped value of one field of one setting, from GET /settings/defaults (contract 0.15.1391): a dot path reads inside the shipped blob
 * (fieldDefault(items, 'documents.marks', 'types.SIGN.signature')), no field reads a scalar setting (fieldDefault(items, 'integrations.outbound_enabled')).
 * `undefined` when the setting has no audit row (never saved: it still holds the shipped value, so there is nothing to show) or the field is not in the
 * shipped blob, so the caller shows no badge and no reset. The endpoint already strips the version counter and the catalogue from the blob.
 */
export function fieldDefault<T = unknown>(items: SettingDefault[] | undefined, key: string, field?: string): T | undefined {
  const it = items?.find((i) => i.key === key);
  if (!it) return undefined;
  let v: unknown = it.default;
  if (field !== undefined) {
    for (const seg of field.split('.')) {
      if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined;
      v = (v as Record<string, unknown>)[seg];
    }
  }
  return v as T | undefined;
}
