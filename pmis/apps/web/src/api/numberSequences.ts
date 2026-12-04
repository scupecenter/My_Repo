import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { NumberSequence, NumberingModule } from './types';

/** Settings > Documents > Numbering (Q106): the numbering sequences of the warehouse documents and forms. Edit only; a new sequence is made by the system. */
export const useNumberSequences = () =>
  useQuery({ queryKey: ['number-sequences'], queryFn: () => api.get<{ items: NumberSequence[] }>('/number-sequences').then((r) => r.items) });

export type SequencePatch = { pattern?: string; reset?: 'never' | 'yearly'; next_value?: number; region_code?: string | null; is_active?: boolean };
export function useSaveNumberSequence() {
  const qc = useQueryClient();
  return useMutation<NumberSequence, ApiError, { key: string; version: number; patch: SequencePatch; reason: string }>({
    mutationFn: ({ key, version, patch, reason }) => api.patch<NumberSequence>(`/number-sequences/${encodeURIComponent(key)}`, { version, body: { ...patch, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['number-sequences'] }); },
  });
}

/** ENG-20 (2920): the unified numbering switch, off by default. System Admin only, a reason and If-Match; the database audits. */
export const useNumberingModule = () =>
  useQuery({ queryKey: ['numbering-module'], queryFn: () => api.get<NumberingModule>('/number-sequences/module') });

export function useSaveNumberingModule() {
  const qc = useQueryClient();
  return useMutation<NumberingModule, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, enabled, reason }) => api.put<NumberingModule>('/number-sequences/module', { version, body: { enabled, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['numbering-module'] }); },
  });
}
