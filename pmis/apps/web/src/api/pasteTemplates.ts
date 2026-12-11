import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { PasteKind } from '@/lib/pasteNames';

/** C5-16 (0.15.10563): save pasted name lists as templates, per person. */
export interface PasteTemplate {
  id: string;
  kind: PasteKind;
  name: string;
  names: string[];
  version: number;
  updated_at: string | null;
}

export const usePasteTemplates = () =>
  useQuery({ queryKey: ['paste-templates'], queryFn: () => api.get<PasteTemplate[]>('/paste-templates') });

export const useSavePasteTemplate = () => {
  const qc = useQueryClient();
  return useMutation<PasteTemplate, ApiError, { kind: PasteKind; name: string; names: string[] }>({
    mutationFn: (v) => api.post<PasteTemplate>('/paste-templates', { body: v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['paste-templates'] }),
  });
};

export const useDeletePasteTemplate = () => {
  const qc = useQueryClient();
  return useMutation<{ removed: number }, ApiError, string>({
    mutationFn: (id) => api.del<{ removed: number }>(`/paste-templates/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['paste-templates'] }),
  });
};
