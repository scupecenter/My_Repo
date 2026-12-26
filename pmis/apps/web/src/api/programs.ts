import { useQuery } from "@tanstack/react-query";
import { api } from "./client";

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
  acceptance: { pac_done: number; pac_total: number; dlp_open: number; fac_done: number; fac_total: number };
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
