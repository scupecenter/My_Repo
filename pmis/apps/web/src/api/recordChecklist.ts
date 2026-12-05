import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type RecordChecklist = S['RecordChecklist'];
export type RecordChecklistItem = S['RecordChecklistItem'];
export type ChecklistKind = RecordChecklist['kind'];

const key = (kind: string, id: string) => ['record-checklist', kind, id] as const;
const base = (kind: string, id: string) => `/checklists/${kind}/${id}`;

/** UX-6 step 1: the checklist of a task, a snag or a register record, with its roll-up. */
export const useRecordChecklist = (kind: ChecklistKind, id: string) =>
  useQuery({ queryKey: key(kind, id), queryFn: () => api.get<RecordChecklist>(base(kind, id)) });

export function useAddRecordChecklistItem(kind: ChecklistKind, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { label: string; weight?: number }) => api.post<RecordChecklistItem>(base(kind, id), { body: v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(kind, id) }),
  });
}

export function useSetRecordChecklistItem(kind: ChecklistKind, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; done: boolean }) => api.patch<RecordChecklistItem>(`${base(kind, id)}/${v.id}`, { body: { done: v.done } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(kind, id) }),
  });
}

export function useRemoveRecordChecklistItem(kind: ChecklistKind, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => api.del<void>(`${base(kind, id)}/${itemId}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(kind, id) }),
  });
}
