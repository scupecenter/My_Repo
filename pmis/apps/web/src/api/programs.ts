// Programs core (Master item 189, migration 999750): optional layer over projects.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

export interface ProgramProject { project_id: string; code: string; name_en: string; name_ar: string | null; status: string }
export interface Program {
  id: string; portfolio_id: string; code: string; name_ar: string | null; name_en: string;
  description: string | null; program_manager_id: string | null; sponsor_id: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CLOSED';
  start_date: string | null; end_date: string | null;
  target_benefits: string[]; projects: ProgramProject[]; project_count: number;
  my_roles: string[]; row_version: number;
}
export interface ProgramCreate {
  reason: string; portfolio_id: string; code: string; name_ar?: string; name_en: string;
  description_ar?: string; description_en?: string;
  program_manager_id?: string | null; sponsor_id?: string | null;
  status?: Program['status']; start_date?: string | null; end_date?: string | null;
  target_benefits?: string[];
}

export const usePrograms = () => useQuery({
  queryKey: ['programs'],
  queryFn: () => api.get<{ items: Program[]; total: number; optional_layer: boolean }>('/programs'),
});

const invalidate = (qc: ReturnType<typeof useQueryClient>) =>
  void qc.invalidateQueries({ queryKey: ['programs'] });

export const useCreateProgram = () => {
  const qc = useQueryClient();
  return useMutation<Program, ApiError, ProgramCreate>({
    mutationFn: (body) => api.post('/programs', { body }),
    onSettled: () => invalidate(qc),
  });
};

export const useAttachProgramProject = () => {
  const qc = useQueryClient();
  return useMutation<Program, ApiError, { id: string; project_id: string; reason: string }>({
    mutationFn: ({ id, project_id, reason }) => api.post(`/programs/${id}/projects`, { body: { project_id, reason } }),
    onSettled: () => invalidate(qc),
  });
};

export const useDetachProgramProject = () => {
  const qc = useQueryClient();
  return useMutation<Program, ApiError, { id: string; project_id: string; reason: string }>({
    mutationFn: ({ id, project_id, reason }) => api.post(`/programs/${id}/projects/remove`, { body: { project_id, reason } }),
    onSettled: () => invalidate(qc),
  });
};
