// Programs core (Master items 3 and 189, migration 999770): optional layer
// over projects, served by the scope-aware pmo_programmes doors. No parallel
// programs table. Every picker is by name/code; ids travel only as option
// values, never typed by hand.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

export interface Program {
  id: string; portfolio_id: string; code: string; name_ar: string | null; name_en: string;
  manager_id: string | null; sponsor_id: string | null;
  status: 'draft' | 'active' | 'on_hold' | 'completed' | 'closed';
  planned_start: string | null; planned_end: string | null;
  project_count: number; my_role: string | null; row_version: number;
}
interface ProgramCreate {
  reason: string; portfolio_id: string; code: string; name_ar?: string; name_en: string;
  status?: Program['status'];
}

export type ProgramRoleCode =
  'PROGRAM_MANAGER' | 'PROGRAM_DIRECTOR' | 'PROGRAM_SPONSOR' | 'PROGRAM_COORDINATOR';

export interface ProgramAssignment {
  programme_id: string; user_id: string; role_code: ProgramRoleCode;
  display_name: string | null; employee_id: string | null;
  valid_from: string; valid_to: string | null; engine_assignment_active: boolean;
}
export interface ProgramBenefit {
  programme_id: string; benefit_id: string;
  benefit_code: string | null; title: string | null; benefit_status: string | null;
  realized_value: number | null; target_value: number | null; portfolio_code: string | null;
}
export interface ProgramOptions {
  programme_id: string;
  portfolio: { id: string; code: string | null };
  projects: {
    project_id: string; code: string; name_en: string; name_ar: string | null;
    status: string; link_state: 'in_this_programme' | 'direct';
  }[];
  assignment_candidates: {
    user_id: string; role_code: ProgramRoleCode;
    display_name: string | null; employee_id: string | null; already_assigned: boolean;
  }[];
  benefits_available: {
    benefit_id: string; benefit_code: string | null; title: string | null;
    benefit_status: string | null; portfolio_code: string | null;
    target_value: number | null; realized_value: number | null;
  }[];
}
export interface ProgramPortfolioOption {
  id: string; code: string; name_en: string; name_ar: string | null;
}

export const usePrograms = () => useQuery({
  queryKey: ['programs'],
  queryFn: () => api.get<{ programmes: Program[]; total: number }>('/pmo-features/programmes'),
});

/** Portfolios the caller may pick from, by code and name (pmo_portfolios). */
export const useProgramPortfolios = () => useQuery({
  queryKey: ['programs', 'portfolios'],
  queryFn: () => api.get<{ portfolios: ProgramPortfolioOption[] }>('/pmo/portfolios'),
});

export const useProgramAssignments = (id: string, enabled: boolean) => useQuery({
  queryKey: ['programs', id, 'assignments'], enabled,
  queryFn: () => api.get<{ assignments: ProgramAssignment[]; total: number }>(
    `/pmo-features/programmes/${id}/assignments`),
});

export const useProgramBenefits = (id: string, enabled: boolean) => useQuery({
  queryKey: ['programs', id, 'benefits'], enabled,
  queryFn: () => api.get<{ benefits: ProgramBenefit[]; total: number }>(
    `/pmo-features/programmes/${id}/benefits`),
});

/** Name/code selection lists; writers only (403 for read-only callers). */
export const useProgramOptions = (id: string, enabled: boolean) => useQuery({
  queryKey: ['programs', id, 'options'], enabled, retry: false,
  queryFn: () => api.get<ProgramOptions>(`/pmo-features/programmes/${id}/options`),
});

const invalidate = (qc: ReturnType<typeof useQueryClient>, id?: string) => {
  void qc.invalidateQueries({ queryKey: ['programs'] });
  if (id) void qc.invalidateQueries({ queryKey: ['programs', id] });
};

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
    onSettled: (_d, _e, v) => invalidate(qc, v.id),
  });
};

export const useDetachProgramProject = () => {
  const qc = useQueryClient();
  return useMutation<Program, ApiError, { id: string; project_id: string; reason: string }>({
    mutationFn: ({ id, project_id, reason }) =>
      api.post(`/pmo-features/programmes/${id}/projects/remove`, { body: { project_id, reason } }),
    onSettled: (_d, _e, v) => invalidate(qc, v.id),
  });
};

export const useSaveProgramAssignment = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError,
    { id: string; user_id: string; role_code: ProgramRoleCode; reason: string }>({
    mutationFn: ({ id, user_id, role_code, reason }) =>
      api.post(`/pmo-features/programmes/${id}/assignments`, { body: { user_id, role_code, reason } }),
    onSettled: (_d, _e, v) => invalidate(qc, v.id),
  });
};

export const useRemoveProgramAssignment = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError,
    { id: string; user_id: string; role_code: ProgramRoleCode; reason: string }>({
    mutationFn: ({ id, user_id, role_code, reason }) =>
      api.post(`/pmo-features/programmes/${id}/assignments/remove`, { body: { user_id, role_code, reason } }),
    onSettled: (_d, _e, v) => invalidate(qc, v.id),
  });
};

export const useAttachProgramBenefit = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; benefit_id: string; reason: string }>({
    mutationFn: ({ id, benefit_id, reason }) =>
      api.post(`/pmo-features/programmes/${id}/benefits`, { body: { benefit_id, reason } }),
    onSettled: (_d, _e, v) => invalidate(qc, v.id),
  });
};

export const useDetachProgramBenefit = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; benefit_id: string; reason: string }>({
    mutationFn: ({ id, benefit_id, reason }) =>
      api.post(`/pmo-features/programmes/${id}/benefits/remove`, { body: { benefit_id, reason } }),
    onSettled: (_d, _e, v) => invalidate(qc, v.id),
  });
};


interface ProgramRef {
  id: string; code: string; name_en: string; name_ar: string | null; status: string;
}
export interface ProgramProjectFigure {
  project_id: string; program_id: string | null;
  code: string; name_en: string; name_ar: string | null;
  sites: number; progress_pct: number | null; planned_pct: number | null;
  spi: number | null; risks_open: number | null; issues_open: number | null;
}
export interface ProgramRollup {
  project_count: number; sites: number;
  progress_pct: number | null; planned_pct: number | null; spi: number | null;
  budget: {
    capex_planned: number; capex_actual: number;
    opex_planned: number; opex_actual: number;
    planned: number; actual: number; variance: number;
  };
  risks_open: number; issues_open: number;
  acceptance: { pac_done: number | null; pac_total: number | null; dlp_open: number | null; fac_done: number | null; fac_total: number | null };
  om_readiness: { sites_ready: number; sites_total: number; pct: number | null } | null;
  benefits: { planned: number; realized: number; realization_pct: number | null; benefit_count?: number; basis?: string };
}
export interface ProgramsPortfolio {
  programs: Array<{ program: ProgramRef; projects: ProgramProjectFigure[]; rollup: ProgramRollup }>;
  standalone_projects: ProgramProjectFigure[];
  standalone_rollup: ProgramRollup;
  totals: ProgramRollup;
  counted_project_ids: string[];
}
export interface ProgramDashboard {
  program: ProgramRef;
  projects: ProgramProjectFigure[];
  rollup: ProgramRollup;
}

/** Programs part 2: leadership portfolio (programs beside standalone projects). */
export const useProgramsPortfolio = () =>
  useQuery({
    queryKey: ["programsPortfolio"],
    queryFn: () => api.get<ProgramsPortfolio>("/programs/portfolio"),
  });

/** Programs part 2: one program's dashboard rollup, its projects only. */
export const useProgramDashboard = (id: string | null) =>
  useQuery({
    queryKey: ["programDashboard", id],
    queryFn: () => api.get<ProgramDashboard>(`/programs/${id}/dashboard`),
    enabled: id !== null,
  });
