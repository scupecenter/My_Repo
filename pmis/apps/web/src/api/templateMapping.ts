import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type TemplateMapping = S['TemplateMapping'];
export type TemplateTaskField = S['TemplateTaskField'];
export type TemplateMappingChange = S['TemplateMappingChange'];
export type TemplateMappingResult = S['TemplateMappingResult'];
export type ImportAlias = S['ImportAlias'];
type ImportAliasInput = S['ImportAliasInput'];

/** Q207: the template mapping screen. */
export const useTemplateMapping = () => useQuery({ queryKey: ['template-mapping'], retry: false, queryFn: () => api.get<TemplateMapping>('/template-mapping') });
export function useSaveMapping() {
  const qc = useQueryClient();
  return useMutation<TemplateMappingResult, ApiError, { changes: TemplateMappingChange[]; reason: string; dry_run: boolean }>({
    mutationFn: (body) => api.post('/template-mapping', { body }),
    onSuccess: (r) => { if (!r.dry_run) { void qc.invalidateQueries({ queryKey: ['template-mapping'] }); void qc.invalidateQueries({ queryKey: ['templates'] }); } },
  });
}

/** Q8 / Q10: the role and region aliases of the import. */
export const useImportAliases = (kind: ImportAliasInput['kind']) =>
  useQuery({ queryKey: ['import-aliases', kind], queryFn: () => api.get<{ items: ImportAlias[]; can_edit: boolean }>('/import-aliases', { query: { kind } }) });
export function useSaveAlias() {
  const qc = useQueryClient();
  return useMutation<ImportAlias, ApiError, ImportAliasInput>({
    mutationFn: (body) => api.put('/import-aliases', { body }),
    onSuccess: (_r, v) => void qc.invalidateQueries({ queryKey: ['import-aliases', v.kind] }),
  });
}

