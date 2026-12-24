import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** PMO register templates (contract 0.15.10423): starter rows for the PMO registers. */
export type PmoRegisterTemplate = components['schemas']['PmoRegisterTemplate'];
export type PmoRegisterTemplateInput = components['schemas']['PmoRegisterTemplateInput'];
export type PmoRegisterTemplateUpdateInput = components['schemas']['PmoRegisterTemplateUpdateInput'];
export type PmoRegisterTemplateList = components['schemas']['PmoRegisterTemplateList'];
export type PmoRegisterTemplateApplyInput = components['schemas']['PmoRegisterTemplateApplyInput'];
export type PmoRegisterTemplateApplyResult = components['schemas']['PmoRegisterTemplateApplyResult'];

export const usePmoRegisterTemplates = (registerKey: string, enabled = true) =>
  useQuery({ queryKey: ['pmo-register-templates', registerKey], enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<PmoRegisterTemplateList>('/pmo-register-templates', { query: { register_key: registerKey } }) });

export function usePmoRegisterTemplateOps(registerKey: string) {
  const qc = useQueryClient();
  const settle = () => {
    void qc.invalidateQueries({ queryKey: ['pmo-register-templates', registerKey] });
    void qc.invalidateQueries({ queryKey: ['register-defs'] });
  };
  return {
    save: useMutation<PmoRegisterTemplate, ApiError, PmoRegisterTemplateInput>({ mutationFn: (body) => api.post('/pmo-register-templates', { body }), onSettled: settle }),
    update: useMutation<PmoRegisterTemplate, ApiError, { id: string; version?: number; body: PmoRegisterTemplateUpdateInput }>({
      mutationFn: ({ id, version, body }) => api.patch(`/pmo-register-templates/${id}`, { version, body }), onSettled: settle,
    }),
    setDefault: useMutation<PmoRegisterTemplate, ApiError, { id: string; reason: string }>({
      mutationFn: ({ id, reason }) => api.post(`/pmo-register-templates/${id}/default`, { body: { reason } }), onSettled: settle,
    }),
    archive: useMutation<PmoRegisterTemplate, ApiError, { id: string; reason: string }>({
      mutationFn: ({ id, reason }) => api.post(`/pmo-register-templates/${id}/archive`, { body: { reason } }), onSettled: settle,
    }),
  };
}

export function useApplyPmoRegisterTemplate(registerKey: string) {
  const qc = useQueryClient();
  return useMutation<PmoRegisterTemplateApplyResult, ApiError, { id: string; body: PmoRegisterTemplateApplyInput }>({
    mutationFn: ({ id, body }) => api.post(`/pmo-register-templates/${id}/apply`, { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['register-records', registerKey] });
      void qc.invalidateQueries({ queryKey: ['register-defs'] });
    },
  });
}

/** Content library (migration 9928): AI prompts, letters, minutes, reports and common mistakes.
 *  Settings `content.library`, off by default; edited in Settings > Registers > PMO register templates. */
export type ContentLibraryKind = 'prompt' | 'letter' | 'minutes' | 'report' | 'mistake';
export const CONTENT_LIBRARY_KINDS: readonly ContentLibraryKind[] = ['prompt', 'letter', 'minutes', 'report', 'mistake'];

export interface ContentLibrarySettings {
  enabled: boolean;
  kinds: ContentLibraryKind[];
  allow_custom: boolean;
  notify_admins: boolean;
}

export const CONTENT_LIBRARY_SEED: ContentLibrarySettings = {
  enabled: false, kinds: [...CONTENT_LIBRARY_KINDS], allow_custom: true, notify_admins: true,
};

export interface ContentLibrarySettingsState {
  settings: ContentLibrarySettings;
  version: number;
  updated_at?: string | null;
}

export const useContentLibrarySettings = () =>
  useQuery({
    queryKey: ['content-library', 'settings'], retry: false, staleTime: 15_000,
    queryFn: () => api.get<ContentLibrarySettingsState>('/pmo-register-templates/content/settings'),
  });

export function useSaveContentLibrarySettings() {
  const qc = useQueryClient();
  return useMutation<ContentLibrarySettingsState, ApiError, { settings: ContentLibrarySettings; reason: string; version: number }>({
    mutationFn: (body) => api.put('/pmo-register-templates/content/settings', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['content-library'] }); },
  });
}
