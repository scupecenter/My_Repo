import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { paths } from './schema';

/** DOM-02: every mutation body is the OpenAPI request body for its route, so
 * a wrong field fails the type check instead of a live 422. */
export type BodyOf<P extends keyof paths, M extends keyof paths[P]> =
  paths[P][M] extends { requestBody: { content: { 'application/json': infer B } } } ? B : never;

/** Batch 1D path C hooks: production callers for the pmo-tail doors. */
import type { Row } from './row';
export type { Row };
const useTailQuery = <T,>(key: string, path: string, enabled = true) =>
  useQuery({ queryKey: [key], enabled, retry: false, queryFn: () => api.get<T>(path) });
function useTailMutation<T, V>(fn: (v: V) => Promise<T>, invalidate: string) {
  const qc = useQueryClient();
  return useMutation<T, Error, V>({ mutationFn: fn, onSettled: () => void qc.invalidateQueries({ queryKey: [invalidate] }) });
}


/** DOM-02 typed request bodies, mirroring the strict service schemas field
 * for field (several OpenAPI request bodies are still generic objects, so
 * these interfaces are the type check that refuses a wrong body). */
export interface ReportScheduleBody {
  id?: string; name: string; cadence: 'daily' | 'weekly' | 'monthly';
  weekday?: number; day_of_month?: number;
  spec?: { report_key?: 'portfolio'; metrics?: string[]; regions?: number[];
    from?: string; to?: string; recipients?: string[] };
  enabled?: boolean; unattended?: boolean;
}
export interface QuorumPolicyBody {
  id?: string; area: string; register_key?: string | null; branch_key?: string;
  parallel_group?: string | null; name_en: string; name_ar: string;
  quorum_n: number; quorum_m: number; reject_n?: number;
  value_field?: string | null; value_min?: number | null; value_max?: number | null;
  currency?: string | null; eligible_user_ids: string[]; is_active?: boolean; reason?: string;
}
export interface QuorumVoteBody {
  policy_id: string; subject_type: string; subject_id: string;
  decision: 'approve' | 'reject' | 'abstain'; round?: number;
  value_amount?: number | null; note?: string;
}
export interface QuorumEvaluateBody {
  area: string; register_key?: string | null; subject_type: string; subject_id: string;
  round?: number; value_amount?: number | null;
}
export interface MaturityAssessmentBody {
  subject_kind: 'project' | 'site'; subject_id: string; level: number; note: string;
  evidence?: Record<string, unknown>;
}
export interface AssuranceAssessBody {
  assurance?: { gate_key: string; criterion_key: string; submitted_by: string;
    assured_by: string | null; assured_at: string | null;
    outcome: 'assured' | 'assured_with_conditions' | 'not_assured' | null;
    conditions: string | null }[];
  today?: string;
}
export interface RiskResponseBody {
  strategy: 'avoid' | 'mitigate' | 'transfer' | 'accept' | 'escalate';
  status?: 'planned' | 'in_progress' | 'done' | 'cancelled';
  owner?: string | null; due_date?: string | null; notes?: string | null;
  portfolio_id?: string | null; site_id?: string | null;
}
export interface ExposureSnapshotBody {
  scope: 'portfolio' | 'site'; site_id?: string | null; portfolio_id?: string | null;
}
export interface RiskAppetiteBody {
  record: { scope_kind: 'organization' | 'portfolio' | 'programme' | 'project';
    scope_ref: string;
    category?: 'overall' | 'financial' | 'schedule' | 'safety' | 'quality' | 'compliance' | 'reputation';
    appetite_level?: 'averse' | 'minimal' | 'cautious' | 'moderate' | 'open' | 'hungry';
    statement_en?: string | null; statement_ar?: string | null;
    max_exposure_amount?: number | null; max_single_risk_amount?: number | null;
    max_critical_risks?: number | null; currency?: string;
    approved_by?: string | null; approved_at?: string | null; review_date?: string | null };
  reason: string;
}
export interface BenefitReviewBody {
  reason: string; benefit_id: string; realized_value: number; outcome: string;
  next_review_date?: string | null;
}
export interface PlcStageBody {
  code: string; nameEn: string; nameAr: string; entryEvidence: string[];
  exitEvidence: string[]; gateKey: string; ownerRole: string; mandatory: boolean;
}
export interface ProjectCopyBody {
  project_id: string; created_by: string;
  template: { code: string; version: number; status: 'draft' | 'published' | 'retired';
    stages: PlcStageBody[] };
  copy_stages?: PlcStageBody[];
  customisation: { before_approval: boolean; explicitly_permitted: boolean;
    adds_optional: string[]; disables_optional: string[]; reorders: boolean;
    removes_mandatory: string[]; quorum: number; quorum_floor: number;
    tolerance_cap: number; tolerance_floor: number; governance_floor_breached: boolean };
  material_reasons: Record<string, string>;
  settings: { category: string; values: { level: string; source: string; value: unknown;
    locked?: boolean; precedence?: number }[] }[];
  submitted_by: string; submitted_at: string;
}
export type ProjectCopyApproveBody = ProjectCopyBody & { reason: string };
export interface ContentSaveBody {
  id?: string; kind: 'prompt' | 'letter' | 'minutes' | 'report_text' | 'mistakes_guide';
  title_en: string; title_ar: string; body_en: string; body_ar: string;
  variables?: string[]; is_archived?: boolean; reason: string;
}
export interface VendorSlaRuleBody {
  id?: string; party_id?: string | null; metric: string; name_en: string; name_ar: string;
  target_value?: number; penalty_per_unit?: number; cap_amount?: number | null;
  currency?: string; period_type?: 'monthly' | 'quarterly'; is_active?: boolean; reason?: string;
}
export interface ScorecardBody {
  party_id: string; period_start: string; period_end: string;
  period_type?: 'monthly' | 'quarterly'; currency?: string; reason?: string;
}
export interface GateDefinitionBody {
  gate_key: string; sequence: number; name_en: string; name_ar: string;
  portfolio_gate?: boolean;
  entry_evidence: { key: string; label_en: string; label_ar?: string | null }[];
  exit_evidence: { key: string; label_en: string; label_ar?: string | null }[];
  quorum_policy_id?: string | null; is_active?: boolean; reason?: string;
}
export interface ChangeBoardBody {
  reason: string; portfolio_id: string; code: string; name_en: string;
  name_ar: string | null; status?: 'active' | 'archived';
}
export interface LaunchSaveBody { kind: string; body: Record<string, unknown>; reason: string }

export const useDemandQueue = () => useTailQuery<{ items: Row[] }>('demandQueue', '/pmo/demands/project-queue');
export const useDemandDrain = () => useTailMutation(() => api.post<Row>('/pmo/demands/project-drain', { body: {} }), 'demandQueue');
export const useDemandCreateNow = () => useTailMutation((id: string) => api.post<Row>(`/pmo/demands/${id}/create-project`, { body: {} }), 'demandQueue');
export const useDemandDedupe = (siteId: string, title: string) =>
  useTailQuery<Row>('demandDedupe', `/pmo/demands/dedupe-check?site_id=${encodeURIComponent(siteId)}&title=${encodeURIComponent(title)}`, !!siteId && title.trim().length >= 3);
export const useDemandCapacity = (siteId: string, amount: string) =>
  useTailQuery<Row>('demandCapacity', `/pmo/demands/intake-capacity?site_id=${encodeURIComponent(siteId)}&amount=${encodeURIComponent(amount || '0')}`, !!siteId);

export const useReportSchedules = () => useTailQuery<{ items: Row[] }>('reportSchedules', '/pmo-reports/schedules');
export const useReportRuns = () => useTailQuery<{ items: Row[] }>('reportRuns', '/pmo-reports/runs');
export const useSaveReportSchedule = () => useTailMutation((body: ReportScheduleBody) => api.put('/pmo-reports/schedules', { body }), 'reportSchedules');
export const useRunReportSchedule = () => useTailMutation((id: string) => api.post<Row>(`/pmo-reports/schedules/${id}/run`, { body: {} }), 'reportRuns');
export const useDeleteReportSchedule = () => useTailMutation((id: string) => api.del(`/pmo-reports/schedules/${id}`), 'reportSchedules');
export const useMetricDrill = (key: string) => useTailQuery<Row>('metricDrill', `/pmo-reports/metrics/${encodeURIComponent(key)}/drill`, !!key);

export const useMilestones = () => useTailQuery<{ items: Row[]; feature_enabled?: boolean; settings_link?: string }>('milestones', '/pmo-finance/payment-milestones');
export const useMilestoneAction = () =>
  useTailMutation((v: { id: string; action: string; reason: string }) =>
    api.post<Row>(`/pmo-finance/payment-milestones/${v.id}/${v.action}`, { body: { reason: v.reason } }), 'milestones');

export const useLaunchScenarios = () => useTailQuery<Row>('launchScenarios', '/launch-scenarios');
export const useLaunchSave = () => useTailMutation((v: LaunchSaveBody) => api.post<Row>('/launch-scenarios', { body: v }), 'launchScenarios');
export const useLaunchPromote = () => useTailMutation((v: { code: string; reason: string }) => api.post<Row>(`/launch-scenarios/${v.code}/promote`, { body: { reason: v.reason } }), 'launchScenarios');
export const useWaveReadiness = () => useTailQuery<Row>('waveReadiness', '/launch-scenarios/wave-readiness');
export const useOrchestrationReadiness = (id: string) => useTailQuery<Row>('orchReadiness', `/projects/${id}/orchestration-readiness`, !!id);

export const useActivationPacks = () => useQuery({ queryKey: ['activationPacks'], retry: false, queryFn: () => api.get<{ items: Row[]; runs: Row[] }>('/settings/activation-packs') });
export const useActivationPreview = (code: string) => useQuery({ queryKey: ['activationPreview', code], enabled: !!code, retry: false, queryFn: () => api.get<Row>(`/settings/activation-packs/${code}/preview`) });
export const useActivationApply = () => useTailMutation((v: { code: string; reason: string }) => api.post<Row>(`/settings/activation-packs/${v.code}/apply`, { body: { reason: v.reason } }), 'activationPacks');
export const useActivationUndo = () => useTailMutation((v: { id: string; reason: string }) => api.post<Row>(`/settings/activation-packs/runs/${v.id}/undo`, { body: { reason: v.reason } }), 'activationPacks');
export const useSettingsHealthStates = () => useQuery({ queryKey: ['healthStates'], retry: false, queryFn: () => api.get<{ items: Row[] }>('/settings/health-states') });
export const useSettingsHealthRun = () => useTailMutation(() => api.post<Row>('/settings/health-states/run', { body: {} }), 'healthStates');

export const useWbsTemplates = () => useTailQuery<{ items: Row[] }>('wbsTemplates', '/pmo-wbs/templates');
export const useApplyWbsTemplate = () => useTailMutation(async (v: { site: string; template_code: string; start_date?: string; reason: string }) => {
  const r = await api.post<Row>(`/pmo-wbs/${v.site}/apply-template`,
    { body: { template_code: v.template_code, start_date: v.start_date, reason: v.reason } });
  // DOM-21: created:0 is an error, never a success message.
  if (!r || Number(r.created ?? 0) <= 0) throw new Error('wbs_template_created_zero');
  return r;
}, 'wbsTemplates');
export const useSaveWbsTemplate = () => useTailMutation((v: { code: string; body: Record<string, unknown> }) =>
  api.put<Row>(`/pmo-wbs/templates/${v.code}`, { body: v.body }), 'wbsTemplates');

export const useContentLibrary = (kind = '') => useTailQuery<{ items: Row[] }>('contentLibrary', `/pmo-register-templates/content${kind ? `?kind=${kind}` : ''}`);
export const useSaveContent = () => useTailMutation((v: ContentSaveBody) => api.post<Row>('/pmo-register-templates/content', { body: v }), 'contentLibrary');

export const useVendorSla = () => useTailQuery<{ rules: Row[]; scorecards: Row[] }>('vendorSla', '/vendor-sla/rules');
export const useSaveVendorSla = () => useTailMutation((v: VendorSlaRuleBody) => api.post<Row>('/vendor-sla/rules', { body: v }), 'vendorSla');
export const useGenerateScorecard = () => useTailMutation((v: ScorecardBody) => api.post<Row>('/vendor-sla/scorecards/generate', { body: v }), 'vendorSla');
export const useGatePresets = () => useTailQuery<{ items: Row[] }>('gatePresets', '/pmo/stage-gates/presets');

export const useDashboardEvm = () => useQuery({ queryKey: ['dashboardEvm'], retry: false, queryFn: () => api.get<Row>('/settings/dashboard-evm') });
export const useRegisterFold = () => useQuery({ queryKey: ['registerFold'], retry: false, queryFn: () => api.get<Row>('/settings/register-fold') });
export const useSpecialistSurfaces = () => useQuery({ queryKey: ['specialistSurfaces'], retry: false, queryFn: () => api.get<Row>('/settings/specialist-surfaces') });
export const useMyDayPmo = () => useTailQuery<Row>('myDayPmo', '/me/day/pmo');

export const useSaveGateDefinition = () => useTailMutation((v: GateDefinitionBody) => api.post<Row>('/pmo/stage-gates/definitions', { body: v }), 'gatePresets');
export const useMaturityAssessment = () => useTailMutation((v: MaturityAssessmentBody) => api.post<Row>('/pmo/stage-gates/maturity/assessments', { body: v }), 'gatePresets');
export const useAssuranceAssess = () => useTailMutation((v: AssuranceAssessBody) => api.post<Row>('/pmo/stage-gates/assurance/assess', { body: v }), 'gatePresets');
export const useRiskResponses = (riskId: string) => useTailQuery<{ items: Row[] }>('riskResponses', `/pmo/risks/${riskId}/responses`, !!riskId);
export const useAddRiskResponse = () => useTailMutation((v: { riskId: string; body: RiskResponseBody }) => api.post<Row>(`/pmo/risks/${v.riskId}/responses`, { body: v.body }), 'riskResponses');
export const useRiskAppetite = () => useTailQuery<Row>('riskAppetite', '/pmo/risks/appetite');
export const useRiskAppetiteCheck = (scopeRef: string) => useTailQuery<Row>('riskAppetiteCheck', `/pmo/risks/appetite/check?scope_kind=organization&scope_ref=${encodeURIComponent(scopeRef)}`, !!scopeRef.trim());
export const useSaveRiskAppetite = () => useTailMutation((v: { kind: 'appetite' | 'reserve' | 'reserve_draw'; body: RiskAppetiteBody }) => api.post<Row>(`/pmo/risk-appetite/${v.kind}`, { body: v.body }), 'riskAppetite');
export const useExposureSnapshot = () => useTailMutation((v: ExposureSnapshotBody) => api.post<Row>('/pmo/risks/exposure-snapshots', { body: v }), 'riskAppetite');
export const useCreateBenefitReview = () => useTailMutation((v: BenefitReviewBody) => api.post<Row>('/pmo/benefit-reviews', { body: v }), 'myDayPmo');
export const useChangeBoards = () => useTailQuery<{ items: Row[] }>('changeBoards', '/pmo-features/change-boards');
export const useCreateChangeBoard = () => useTailMutation((v: ChangeBoardBody) => api.post<Row>('/pmo-features/change-boards', { body: v }), 'changeBoards');

export const useQuorumPolicies = () => useTailQuery<{ items: Row[] }>('quorumPolicies', '/approval-quorum/policies');
export const useSaveQuorumPolicy = () => useTailMutation((v: QuorumPolicyBody) => api.post<Row>('/approval-quorum/policies', { body: v }), 'quorumPolicies');
export const useCastVote = () => useTailMutation((v: QuorumVoteBody) => api.post<Row>('/approval-quorum/votes', { body: v }), 'quorumPolicies');
export const useEvaluateQuorum = () => useTailMutation((v: QuorumEvaluateBody) => api.post<Row>('/approval-quorum/evaluate', { body: v }), 'quorumPolicies');
export const useCopyProjectPreview = () => useTailMutation((v: ProjectCopyBody) => api.post<Row>('/pmo/plc/project-copy/preview', { body: v }), 'wbsTemplates');
export const useCopyProjectApprove = () => useTailMutation((v: ProjectCopyApproveBody) => api.post<Row>('/pmo/plc/project-copy/approve', { body: v }), 'wbsTemplates');
export const useFacRetention = () => useTailQuery<Row>('facRetention', '/om/fac');
export const useLabelGaps = () => useQuery({ queryKey: ['labelGaps'], retry: false, queryFn: () => api.get<{ items: Row[] }>('/settings/label-gaps') });
export const useEnginePaths = () => useQuery({ queryKey: ['enginePaths'], retry: false, queryFn: () => api.get<{ items: Row[] }>('/settings/system-values/engines') });
export const useCreateSigningKey = () => useTailMutation((reason: string) => api.post<Row>('/settings/system-values/signing-key', { body: { reason } }), 'enginePaths');
