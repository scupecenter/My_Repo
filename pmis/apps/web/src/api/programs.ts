// Programs core (Master item 189, migration 999750): optional layer over projects.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

interface ProgramProject { project_id: string; code: string; name_en: string; name_ar: string | null; status: string }
export interface Program {
  id: string; portfolio_id: string; code: string; name_ar: string | null; name_en: string;
  description: string | null; program_manager_id: string | null; sponsor_id: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CLOSED';
  start_date: string | null; end_date: string | null;
  target_benefits: string[]; projects: ProgramProject[]; project_count: number;
  my_roles: string[]; row_version: number;
}
interface ProgramCreate {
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

// MRG-05 dashboard scope (202612312410): leadership portfolio view and
// per-programme dashboard over the same programme core.
export interface ProgramDashboardScope {
  id: string; code: string; name_en: string; name_ar: string | null;
  status: string; portfolio_id: string; my_role: string | null; my_roles: string[];
}
export interface ProgramsPortfolio {
  programmes: ProgramDashboardScope[];
  links: { programme_id: string; project_id: string; code: string; name_en: string; name_ar: string | null; status: string }[];
  hidden_project_ids: string[];
  linked_benefit_ids: string[];
  totals: { programme_count: number; project_count: number; double_count: number; counting_rule: string };
  model: string;
}
export const useProgramsPortfolio = () => useQuery({
  queryKey: ['programs', 'portfolio'],
  queryFn: () => api.get<ProgramsPortfolio>('/programs/portfolio'),
});
export interface ProgramDashboard {
  program: Program;
  projects_by_status: Record<string, number>;
  project_count: number;
  target_benefit_count: number;
  escalations: { id: string; stage: string; due_at: string | null; scope_type: string }[];
  my_role: string | null;
}
export const useProgramDashboard = (id: string | null) => useQuery({
  queryKey: ['programs', id, 'dashboard'],
  queryFn: () => api.get<ProgramDashboard>(`/programs/${id}/dashboard`),
  enabled: Boolean(id),
});
