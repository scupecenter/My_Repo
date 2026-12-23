import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * Day-0 onboarding wizard + sector automation blueprints (contract 0.15.99980,
 * migration 99980). Admin only; writes carry a reason and settings writes the
 * read version as If-Match, like the other settings screens.
 */
const refresh = (qc: QueryClient, ...ks: string[]) =>
  ks.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));

interface Day0Settings {
  enabled: boolean; show_banner: boolean; require_positions: boolean;
  require_connectors: boolean; require_initial_data: boolean;
  allow_skip_optional: boolean; require_reason: boolean;
  version: number; can_edit: boolean; updated_at: string | null; updated_by: string | null;
}
export type Day0StepStatus = 'pending' | 'done' | 'skipped';
interface Day0Step {
  step: string; status: Day0StepStatus; choice: string | null; detail: string | null;
  updated_at: string | null; required: boolean; link: string;
  verify: { state: 'verified' | 'not_verified' | 'manual'; detail: string };
}
interface Day0Status { settings: Day0Settings; completed_at: string | null; steps: Day0Step[] }

export const useDay0 = () =>
  useQuery({ queryKey: ['day0-wizard'], retry: false, queryFn: () => api.get<Day0Status>('/settings/client-setup/day0') });
export const useSetDay0Settings = () => {
  const qc = useQueryClient();
  return useMutation<Day0Settings, ApiError, { version: number; reason: string } & Omit<Day0Settings, 'version' | 'can_edit' | 'updated_at' | 'updated_by'>>({
    mutationFn: ({ version, ...body }) => api.put('/settings/client-setup/day0/settings', { version, body }),
    onSettled: () => refresh(qc, 'day0-wizard'),
  });
};
export const useRecordDay0Step = () => {
  const qc = useQueryClient();
  return useMutation<Day0Status, ApiError, { step: string; status: Day0StepStatus; reason: string }>({
    mutationFn: (body) => api.post('/settings/client-setup/day0/steps', { body }),
    onSettled: () => refresh(qc, 'day0-wizard'),
  });
};
export const useCompleteDay0 = () => {
  const qc = useQueryClient();
  return useMutation<Day0Status, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/client-setup/day0/completion', { body }),
    onSettled: () => refresh(qc, 'day0-wizard'),
  });
};

interface BlueprintSettings {
  enabled: boolean; require_preview: boolean; allow_register_rules: boolean;
  max_instances: number; default_enabled_on_apply: boolean; allow_delete: boolean;
  version: number; can_edit: boolean; updated_at: string | null; updated_by: string | null;
}
interface BlueprintRule {
  suffix: string; kind: string; name_en: string; name_ar: string;
  trigger: string; action: string;
}
export interface SectorBlueprint {
  id: string; sector: string; sector_en: string; sector_ar: string; version: number;
  name_en: string; name_ar: string; description_en: string; description_ar: string;
  needs_register: boolean; rules: BlueprintRule[];
}
interface BlueprintInstance {
  id: string; blueprint_id: string; sector: string; blueprint_version: number;
  instance_code: string; params: Record<string, unknown>; status: 'active' | 'disabled';
  version: number; created_at: string; updated_at: string;
  flows: { id: string; code: string; name_en: string; name_ar: string; enabled: boolean; version: number }[];
}
interface BlueprintList {
  settings: BlueprintSettings; blueprints: SectorBlueprint[];
  registers: { register_key: string; name_en: string; name_ar: string | null }[];
  instances: BlueprintInstance[];
}
export interface BlueprintParams {
  instance_code: string; register_key: string | null; idle_days: number;
  report_every_hours: number; audience_module: string | null; enabled_on_apply: boolean;
}
export interface BlueprintPreview {
  blueprint_id: string; valid: boolean; rule_count: number;
  errors: { path: string; code: string; message: string }[]; collisions: string[];
  flows: { code: string; name_en: string; name_ar: string; blueprint_rule_kind: string }[];
}

export const useBlueprints = () =>
  useQuery({ queryKey: ['sector-blueprints'], retry: false, queryFn: () => api.get<BlueprintList>('/settings/automation-blueprints') });
export const useSetBlueprintSettings = () => {
  const qc = useQueryClient();
  return useMutation<BlueprintSettings, ApiError, { version: number; reason: string } & Omit<BlueprintSettings, 'version' | 'can_edit' | 'updated_at' | 'updated_by'>>({
    mutationFn: ({ version, ...body }) => api.put('/settings/automation-blueprints/settings', { version, body }),
    onSettled: () => refresh(qc, 'sector-blueprints'),
  });
};
export const previewBlueprint = (blueprint_id: string, params: BlueprintParams) =>
  api.post<BlueprintPreview>('/settings/automation-blueprints/previews', { body: { blueprint_id, params } });
export const useApplyBlueprint = () => {
  const qc = useQueryClient();
  return useMutation<BlueprintInstance, ApiError, { blueprint_id: string; params: BlueprintParams; previewed: boolean; reason: string }>({
    mutationFn: (body) => api.post('/settings/automation-blueprints/instances', { body }),
    onSettled: () => refresh(qc, 'sector-blueprints'),
  });
};
export const useBlueprintInstanceAction = () => {
  const qc = useQueryClient();
  return useMutation<BlueprintInstance | { id: string; deleted: boolean }, ApiError,
    { id: string; action: 'enable' | 'disable' | 'delete'; version: number; reason: string }>({
    mutationFn: ({ id, action, ...body }) =>
      api.post(`/settings/automation-blueprints/instances/${id}/${{ enable: 'activation', disable: 'deactivation', delete: 'deletion' }[action]}`, { body }),
    onSettled: () => refresh(qc, 'sector-blueprints'),
  });
};
