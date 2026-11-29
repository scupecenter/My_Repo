import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/** Contract 0.15.1621 (migration 1621): the column names a register import also accepts (Settings > Imports). */
/** Contract 0.15.3999 (migration 3999): the column names a register import also accepts (Settings > Imports). */
export type ImportHeaderAlias = components['schemas']['ImportHeaderAlias'];
export type ImportHeaderAliasInput = components['schemas']['ImportHeaderAliasInput'];

export const useHeaderAliases = () => useQuery({ queryKey: ['import-header-aliases'], retry: false, queryFn: () => api.get<{ items: ImportHeaderAlias[]; can_edit: boolean }>('/import-header-aliases') });
export const useSaveHeaderAlias = () => {
  const qc = useQueryClient();
  return useMutation<ImportHeaderAlias, ApiError, ImportHeaderAliasInput>({
    mutationFn: (body) => api.put('/import-header-aliases', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['import-header-aliases'] }); },
  });
};
