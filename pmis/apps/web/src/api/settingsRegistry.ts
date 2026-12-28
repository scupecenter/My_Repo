import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** One scoped layer row of a registry key (migration 9642): the value set at that layer and its If-Match version. */
interface SettingLayer {
  scope: 'system' | 'project' | 'user' | 'device';
  project: string | null;
  user: string | null;
  device: string | null;
  value: unknown;
  version: number;
  updated_at: string | null;
}

/**
 * One row of GET /settings/registry (9639, declaration fields and layers added by 9642): the key declared
 * once in the registry — group, kind, default, scopes, validation, editor, audit policy, consumers,
 * sensitivity — with the value in force. Sensitive values arrive masked (null); the admin types a new
 * value to change one, the stored value is never shown.
 */
export interface SettingsRegistryItem {
  key: string;
  group: string;
  kind: 'bool' | 'int' | 'text' | 'int_list' | 'array' | 'object';
  default: unknown;
  value: string | null;
  current_value: unknown;
  is_set: boolean;
  /** If-Match version of the global row; 0 when no admin set a value yet. */
  value_version: number;
  owner_door: string | null;
  screen: string | null;
  description: string | null;
  scopes: string[];
  validation: { enum?: unknown[]; min?: number; max?: number; pattern?: string; max_length?: number; required_keys?: string[] };
  editor: { control?: string; section?: string | null; label_en?: string | null; label_ar?: string | null; order?: number };
  audit_policy: { reason_required?: boolean; step_up?: boolean; confirm?: boolean };
  consumers: { surface: string; route: string | null; en: string | null; ar: string | null }[];
  sensitive: boolean;
  layers: SettingLayer[];
  updated_at: string | null;
  updated_by_name: string | null;
}

export interface SettingsRegistry {
  items: SettingsRegistryItem[];
  version: number;
  total: number;
  no_screen: number;
  unverified: number;
}

interface SettingsRegistryCompleteness {
  complete: boolean;
  total_registered: number;
  in_settings_missing: string[];
  in_system_values_missing: string[];
  in_scoped_missing: string[];
  rows_missing_owner: string[];
  rows_missing_screen: string[];
  no_screen: string[];
}

/** GET /settings/registry: every declared key with its declaration and value in force. Admins only. */
export const useSettingsRegistry = () =>
  useQuery({ queryKey: ['settings-registry'], retry: false, queryFn: () => api.get<SettingsRegistry>('/settings/registry') });

/** GET /settings/registry/completeness: keys or declarations the completeness check still flags. */
export const useSettingsRegistryCompleteness = () =>
  useQuery({
    queryKey: ['settings-registry-completeness'],
    retry: false,
    queryFn: () => api.get<SettingsRegistryCompleteness>('/settings/registry/completeness'),
  });

interface CredentialRotationHealth {
  affected_rows: { audit_id: number; at: string; action: string; key: string }[];
  affected_count: number;
  keys_to_rotate: string[];
  metadata?: { name: string; status: string; kek_version: number | null; last_rotation: string }[];
  action: string;
}

/** GET /settings/credential-rotation-health (SET-05): audit rows still carrying an
 * unmasked credential, id/time/key only — the admin rotates those credentials. */
export const useCredentialRotationHealth = () =>
  useQuery({
    queryKey: ['settings-credential-rotation-health'],
    retry: false,
    queryFn: () => api.get<CredentialRotationHealth>('/settings/credential-rotation-health'),
  });

/** SET-05: record that a listed credential was rotated in its own door. */
export const useRecordCredentialRotation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) =>
      api.post<CredentialRotationHealth>('/settings/credential-rotation/record', { body: { key } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings-credential-rotation-health'] }),
  });
};

interface SaveSettingValue {
  key: string;
  scope: string;
  project?: string;
  user?: string;
  device?: string;
  value: unknown;
  reason: string;
  /** If-Match version of the target row (the global value_version, or a layer version). */
  version?: number;
}

/**
 * PUT /settings/engine/value: the one write door (9640). The database enforces the registered key, the
 * declared scope and value rule, the reason and If-Match, and writes the audit row; a declared step-up is
 * answered by the client's step-up handler and the save is retried once.
 */
export const useSaveSettingValue = () => {
  const qc = useQueryClient();
  return useMutation<{ key: string; scope: string; value: unknown; version: number }, Error, SaveSettingValue>({
    mutationFn: ({ version, ...body }) => api.put<{ key: string; scope: string; value: unknown; version: number }>('/settings/engine/value', { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['settings-registry'] });
      void qc.invalidateQueries({ queryKey: ['settings-defaults'] });
    },
  });
};

/** DELETE /settings/engine/value: clear one layer; resolution falls back to the next layer, then the default. */
export const useDeleteSettingValue = () => {
  const qc = useQueryClient();
  return useMutation<{ key: string; scope: string; deleted: boolean }, Error, Omit<SaveSettingValue, 'value' | 'version'>>({
    mutationFn: (body) => api.del<{ key: string; scope: string; deleted: boolean }>('/settings/engine/value', { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['settings-registry'] });
      void qc.invalidateQueries({ queryKey: ['settings-defaults'] });
    },
  });
};

interface SecurityPreflight { ok: boolean; checked_at: string; checks: { name: string; status: string; kek_version: number | null; detail: string }[] }
/** GET /settings/security/preflight (SET-05): KEK/trust-bundle health, metadata only. */
export const useSecurityPreflight = () =>
  useQuery({ queryKey: ['settings-security-preflight'], queryFn: () => api.get<SecurityPreflight>('/settings/security/preflight') });
