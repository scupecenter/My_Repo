import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** Batch 1D path C hooks: production callers for the pmo-tail doors. */
export type Row = Record<string, unknown>;
const useTailQuery = <T,>(key: string, path: string, enabled = true) =>
  useQuery({ queryKey: [key], enabled, retry: false, queryFn: () => api.get<T>(path) });
function useTailMutation<T, V>(fn: (v: V) => Promise<T>, invalidate: string) {
  const qc = useQueryClient();
  return useMutation<T, Error, V>({ mutationFn: fn, onSettled: () => void qc.invalidateQueries({ queryKey: [invalidate] }) });
}

export const useDemandQueue = () => useTailQuery<{ items: Row[] }>('demandQueue', '/pmo/demands/project-queue');
export const useDemandDrain = () => useTailMutation(() => api.post<Row>('/pmo/demands/project-drain', { body: {} }), 'demandQueue');
export const useDemandCreateNow = () => useTailMutation((id: string) => api.post<Row>(`/pmo/demands/${id}/create-project`, { body: {} }), 'demandQueue');
export const useDemandDedupe = (siteId: string, title: string) =>
  useTailQuery<Row>('demandDedupe', `/pmo/demands/dedupe-check?site_id=${encodeURIComponent(siteId)}&title=${encodeURIComponent(title)}`, !!siteId && title.trim().length >= 3);
export const useDemandCapacity = (siteId: string, amount: string) =>
  useTailQuery<Row>('demandCapacity', `/pmo/demands/intake-capacity?site_id=${encodeURIComponent(siteId)}&amount=${encodeURIComponent(amount || '0')}`, !!siteId);

export const useReportSchedules = () => useTailQuery<{ items: Row[] }>('reportSchedules', '/pmo-reports/schedules');
export const useReportRuns = () => useTailQuery<{ items: Row[] }>('reportRuns', '/pmo-reports/runs');
export const useSaveReportSchedules = () => useTailMutation((items: Row[]) => api.put('/pmo-reports/schedules', { body: { items } }), 'reportSchedules');
export const useRunReportSchedule = () => useTailMutation((id: string) => api.post<Row>(`/pmo-reports/schedules/${id}/run`, { body: {} }), 'reportRuns');
export const useDeleteReportSchedule = () => useTailMutation((id: string) => api.del(`/pmo-reports/schedules/${id}`), 'reportSchedules');
export const useMetricDrill = (key: string) => useTailQuery<Row>('metricDrill', `/pmo-reports/metrics/${encodeURIComponent(key)}/drill`, !!key);

export const useMilestones = () => useTailQuery<{ items: Row[] }>('milestones', '/pmo-finance/payment-milestones');
export const useMilestoneAction = () =>
  useTailMutation((v: { id: string; action: string; reason: string }) =>
    api.post<Row>(`/pmo-finance/payment-milestones/${v.id}/${v.action}`, { body: { reason: v.reason } }), 'milestones');

export const useLaunchScenarios = () => useTailQuery<Row>('launchScenarios', '/launch-scenarios');
export const useLaunchSave = () => useTailMutation((v: Row) => api.post<Row>('/launch-scenarios', { body: v }), 'launchScenarios');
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
export const useApplyWbsTemplate = () => useTailMutation((v: { site: string; template_code: string; reason: string }) =>
  api.post<Row>(`/pmo-wbs/${v.site}/apply-template`, { body: { template_code: v.template_code, reason: v.reason } }), 'wbsTemplates');

export const useContentLibrary = (kind = '') => useTailQuery<{ items: Row[] }>('contentLibrary', `/pmo-register-templates/content${kind ? `?kind=${kind}` : ''}`);
export const useSaveContent = () => useTailMutation((v: Row) => api.post<Row>('/pmo-register-templates/content', { body: v }), 'contentLibrary');

export const useVendorSla = () => useTailQuery<{ rules: Row[]; scorecards: Row[] }>('vendorSla', '/vendor-sla/rules');
export const useSaveVendorSla = () => useTailMutation((v: Row) => api.post<Row>('/vendor-sla/rules', { body: v }), 'vendorSla');
export const useGenerateScorecard = () => useTailMutation((v: Row) => api.post<Row>('/vendor-sla/scorecards/generate', { body: v }), 'vendorSla');
export const useGatePresets = () => useTailQuery<{ items: Row[] }>('gatePresets', '/pmo/stage-gates/presets');

export const useDashboardEvm = () => useQuery({ queryKey: ['dashboardEvm'], retry: false, queryFn: () => api.get<Row>('/settings/dashboard-evm') });
export const useRegisterFold = () => useQuery({ queryKey: ['registerFold'], retry: false, queryFn: () => api.get<Row>('/settings/register-fold') });
export const useSpecialistSurfaces = () => useQuery({ queryKey: ['specialistSurfaces'], retry: false, queryFn: () => api.get<Row>('/settings/specialist-surfaces') });
export const useMyDayPmo = () => useTailQuery<Row>('myDayPmo', '/me/day/pmo');

export const useSaveGateDefinition = () => useTailMutation((v: Row) => api.post<Row>('/pmo/stage-gates/definitions', { body: v }), 'gatePresets');
export const useMaturityAssessment = () => useTailMutation((v: Row) => api.post<Row>('/pmo/stage-gates/maturity/assessments', { body: v }), 'gatePresets');
export const useAssuranceAssess = () => useTailMutation((v: Row) => api.post<Row>('/pmo/stage-gates/assurance/assess', { body: v }), 'gatePresets');
export const useRiskResponses = (riskId: string) => useTailQuery<{ items: Row[] }>('riskResponses', `/pmo/risks/${riskId}/responses`, !!riskId);
export const useAddRiskResponse = () => useTailMutation((v: { riskId: string; body: Row }) => api.post<Row>(`/pmo/risks/${v.riskId}/responses`, { body: v.body }), 'riskResponses');
export const useRiskAppetite = () => useTailQuery<Row>('riskAppetite', '/pmo/risks/appetite');
export const useRiskAppetiteCheck = () => useTailQuery<Row>('riskAppetiteCheck', '/pmo/risks/appetite/check');
export const useSaveRiskAppetite = () => useTailMutation((v: { kind: string; body: Row }) => api.post<Row>(`/pmo/risk-appetite/${v.kind}`, { body: v.body }), 'riskAppetite');
export const useExposureSnapshot = () => useTailMutation((v: Row) => api.post<Row>('/pmo/risks/exposure-snapshots', { body: v }), 'riskAppetite');
export const useCreateBenefitReview = () => useTailMutation((v: Row) => api.post<Row>('/pmo/benefit-reviews', { body: v }), 'myDayPmo');
export const usePmoRefs = () => useTailQuery<Row>('pmoRefs', '/pmo-features/refs');
export const useChangeBoards = () => useTailQuery<{ items: Row[] }>('changeBoards', '/pmo-features/change-boards');
export const useCreateChangeBoard = () => useTailMutation((v: Row) => api.post<Row>('/pmo-features/change-boards', { body: v }), 'changeBoards');

export const useQuorumPolicies = () => useTailQuery<{ items: Row[] }>('quorumPolicies', '/approval-quorum/policies');
export const useSaveQuorumPolicy = () => useTailMutation((v: Row) => api.post<Row>('/approval-quorum/policies', { body: v }), 'quorumPolicies');
export const useCastVote = () => useTailMutation((v: Row) => api.post<Row>('/approval-quorum/votes', { body: v }), 'quorumPolicies');
export const useEvaluateQuorum = () => useTailMutation((v: Row) => api.post<Row>('/approval-quorum/evaluate', { body: v }), 'quorumPolicies');
export const useCopyProjectPreview = () => useTailMutation((v: Row) => api.post<Row>('/pmo/plc/project-copy/preview', { body: v }), 'wbsTemplates');
export const useCopyProjectApprove = () => useTailMutation((v: Row) => api.post<Row>('/pmo/plc/project-copy/approve', { body: v }), 'wbsTemplates');
export const useFacRetention = () => useTailQuery<Row>('facRetention', '/om/fac');
export const useLabelGaps = () => useQuery({ queryKey: ['labelGaps'], retry: false, queryFn: () => api.get<{ items: Row[] }>('/settings/label-gaps') });
export const useEnginePaths = () => useQuery({ queryKey: ['enginePaths'], retry: false, queryFn: () => api.get<{ items: Row[] }>('/settings/system-values/engines') });
export const useCreateSigningKey = () => useTailMutation((reason: string) => api.post<Row>('/settings/system-values/signing-key', { body: { reason } }), 'enginePaths');
