import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

interface GovernanceSettings {
  enabled: boolean;
  discount_rate_pct: number;
  cost_of_delay_per_week_pct: number;
  readiness_require_all: boolean;
  workforce: {
    horizon_periods: number;
    target_utilisation_pct: number;
    overload_pct: number;
    contractor_share_cap_pct: number;
    succession_cover_min: number;
  };
  reprioritization: { require_human_approval: boolean; min_score_delta: number };
  business_case: { leakage_warn_pct: number; pir_due_days: number };
  authority_matrix?: { enabled: boolean; rows: Array<Record<string, unknown>> };
}
interface GovernanceSettingsState { settings: GovernanceSettings; version: number; updated_at: string | null }

interface BusinessCaseItem {
  id: string; code: string; title_en: string;
  appraisal: { npv: number; irr_pct: number | null; roi_pct: number | null; payback_periods: number | null };
  health: { benefits_leakage_pct: number | null; pir_status: string };
}
interface ReadinessItem {
  id: string; subject_key: string;
  gate: { complete_pct: number; on_air_allowed: boolean; missing: string[] };
}
interface WorkforceItem {
  scenario: string; skill: string; period: string; gap_fte: number; status: string;
  skill_gap?: string | null; succession_gap?: string | null;
}
interface GoalAlignmentItem {
  goal_id: string; title_en: string;
  alignment: { score: number; gaps: string[] };
}
interface ReprioritizationItem {
  id: string; trigger_kind: string; status: string;
  proposal?: { proposals?: Array<{ material: boolean; project_key: string; from_rank: number; to_rank: number }> } | null;
}
interface SectionResponse<T> { items: T[] }
interface AssuranceResponse { coverage?: { coverage_pct: number; assured: number; total: number } }
interface DecisionsResponse {
  analytics?: { pass_rate_pct: number };
  evidence_pack?: { completeness_pct: number };
}

export const useGovernanceSettings = () => useQuery({ queryKey: ["pmoGovernanceSettings"], retry: false,
  queryFn: () => api.get<GovernanceSettingsState>("/settings/pmo-governance") });

export function useGovernanceSection(section: "business-cases", enabled: boolean):
  ReturnType<typeof useQuery<SectionResponse<BusinessCaseItem>>>;
export function useGovernanceSection(section: "readiness", enabled: boolean):
  ReturnType<typeof useQuery<SectionResponse<ReadinessItem>>>;
export function useGovernanceSection(section: "gate-assurance", enabled: boolean):
  ReturnType<typeof useQuery<AssuranceResponse>>;
export function useGovernanceSection(section: "decisions", enabled: boolean):
  ReturnType<typeof useQuery<DecisionsResponse>>;
export function useGovernanceSection(section: "workforce", enabled: boolean):
  ReturnType<typeof useQuery<SectionResponse<WorkforceItem>>>;
export function useGovernanceSection(section: "goals-alignment", enabled: boolean):
  ReturnType<typeof useQuery<SectionResponse<GoalAlignmentItem>>>;
export function useGovernanceSection(section: "reprioritization", enabled: boolean):
  ReturnType<typeof useQuery<SectionResponse<ReprioritizationItem>>>;
export function useGovernanceSection(section: string, enabled: boolean):
  ReturnType<typeof useQuery<SectionResponse<unknown> | AssuranceResponse | DecisionsResponse>> {
  return useQuery({
    queryKey: ["pmoGovernance", section], enabled, retry: false,
    queryFn: () => api.get<SectionResponse<unknown>>(`/pmo/governance/${section}`) });
}

export function useGovernanceDecide() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { id: string; body: Record<string, unknown> }) =>
    api.post(`/pmo/governance/reprioritization/${v.id}/decide`, { body: v.body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoGovernance"] }); } });
}
export function useGovernanceSettingsSave() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { body: Record<string, unknown>; version: number }) =>
    api.put<GovernanceSettingsState>("/settings/pmo-governance", { body: v.body, version: v.version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoGovernanceSettings"] }); void qc.invalidateQueries({ queryKey: ["pmoGovernance"] }); } });
}
