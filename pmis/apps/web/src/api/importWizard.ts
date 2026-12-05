import { useMutation } from '@tanstack/react-query';
import { api, postFormDownload, type ApiError } from './client';
import type { components } from './schema';
import { UI_FEATURES_SEED, useUiFeatures } from './uiFeatures';

/** FR-16 (contract 0.15.1423): the import wizard of a register template. It only proposes; the cleaned file goes through the normal upload. */
export type ImportWizardAnalysis = components['schemas']['ImportWizardAnalysis'];
export type UiImportWizard = components['schemas']['UiImportWizard'];
export const IMPORT_WIZARD_SEED: UiImportWizard = UI_FEATURES_SEED.import_wizard ?? { auto_map: false, cleanup: false, match_lists: false };

export function useImportWizardSettings(): UiImportWizard {
  return { ...IMPORT_WIZARD_SEED, ...useUiFeatures().import_wizard };
}

export interface WizardInput { templateId: string; file: File; mapping?: Record<string, number | null>; fixKinds?: string[] }

function form(v: WizardInput, mode: 'analyse' | 'file'): FormData {
  const fd = new FormData();
  fd.append('file', v.file);
  fd.append('mode', mode);
  if (v.mapping) fd.append('mapping', JSON.stringify(v.mapping));
  if (mode === 'file' && v.fixKinds) fd.append('fix_kinds', v.fixKinds.join(','));
  return fd;
}

export function useWizardAnalyse() {
  return useMutation<ImportWizardAnalysis, ApiError, WizardInput>({
    mutationFn: (v) => api.post<ImportWizardAnalysis>(`/templates/${encodeURIComponent(v.templateId)}/wizard`, { body: form(v, 'analyse') }),
  });
}

export function useWizardFile() {
  return useMutation<string, ApiError, WizardInput>({
    mutationFn: (v) => postFormDownload(`/templates/${encodeURIComponent(v.templateId)}/wizard`, form(v, 'file')),
  });
}
