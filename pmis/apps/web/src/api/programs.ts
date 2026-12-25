// Programs core (Master item 189, migration 999770; admin surface folded
// from duplicate carrier #4486): optional layer over projects, served by
// the scope-aware pmo_programmes doors. No parallel programs table.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

export interface Program {
  id: string; portfolio_id: string; code: string; name_ar: string | null; name_en: string;
  manager_id: string | null; sponsor_id: string | null;
  status: 'draft' | 'active' | 'on_hold' | 'completed' | 'closed';
  planned_start: string | null; planned_end: string | null;
  project_count: number; my_role: string | null; row_version: number;
}
export interface ProgramCreate {
  reason: string; portfolio_id: string; code: string; name_ar?: string; name_en: string;
  status?: Program['status'];
}

export const usePrograms = () => useQuery({
  queryKey: ['programs'],
  queryFn: () => api.get<{ programmes: Program[]; total: number }>('/pmo-features/programmes'),
});

const invalidate = (qc: ReturnType<typeof useQueryClient>) =>
  void qc.invalidateQueries({ queryKey: ['programs'] });

export const useCreateProgram = () => {
  const qc = useQueryClient();
  return useMutation<Program, ApiError, ProgramCreate>({
    mutationFn: (body) => api.post('/pmo-features/programmes', { body }),
    onSettled: () => invalidate(qc),
  });
};

export const useAttachProgramProject = () => {
  const qc = useQueryClient();
  return useMutation<Program, ApiError, { id: string; project_id: string; reason: string }>({
    mutationFn: ({ id, project_id, reason }) =>
      api.post(`/pmo-features/programmes/${id}/projects`, { body: { project_id, reason } }),
    onSettled: () => invalidate(qc),
  });
};

export const useDetachProgramProject = () => {
  const qc = useQueryClient();
  return useMutation<Program, ApiError, { id: string; project_id: string; reason: string }>({
    mutationFn: ({ id, project_id, reason }) =>
      api.post(`/pmo-features/programmes/${id}/projects/remove`, { body: { project_id, reason } }),
    onSettled: () => invalidate(qc),
  });
};
