import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** Batch 1D path C hooks: production callers for the pmo-tail doors. */
export type Row = Record<string, unknown>;
const q = <T,>(key: string, path: string, enabled = true) =>
  useQuery({ queryKey: [key], enabled, retry: false, queryFn: () => api.get<T>(path) });
function mut<T, V>(fn: (v: V) => Promise<T>, invalidate: string) {
  const qc = useQueryClient();
  return useMutation<T, Error, V>({ mutationFn: fn, onSettled: () => void qc.invalidateQueries({ queryKey: [invalidate] }) });
}

export const useDemandQueue = () => q<{ items: Row[] }>('demandQueue', '/pmo/demands/project-queue');
export const useDemandDrain = () => mut(() => api.post<Row>('/pmo/demands/project-drain', { body: {} }), 'demandQueue');
export const useDemandCreateNow = () => mut((id: string) => api.post<Row>(`/pmo/demands/${id}/create-project`, { body: {} }), 'demandQueue');
export const useDemandDedupe = (siteId: string, title: string) =>
  q<Row>('demandDedupe', `/pmo/demands/dedupe-check?site_id=${encodeURIComponent(siteId)}&title=${encodeURIComponent(title)}`, !!siteId && title.trim().length >= 3);
export const useDemandCapacity = (siteId: string, amount: string) =>
  q<Row>('demandCapacity', `/pmo/demands/intake-capacity?site_id=${encodeURIComponent(siteId)}&amount=${encodeURIComponent(amount || '0')}`, !!siteId);

export const useReportSchedules = () => q<{ items: Row[] }>('reportSchedules', '/pmo-reports/schedules');
export const useReportRuns = () => q<{ items: Row[] }>('reportRuns', '/pmo-reports/runs');
export const useSaveReportSchedules = () => mut((items: Row[]) => api.put('/pmo-reports/schedules', { body: { items } }), 'reportSchedules');
export const useRunReportSchedule = () => mut((id: string) => api.post<Row>(`/pmo-reports/schedules/${id}/run`, { body: {} }), 'reportRuns');
export const useDeleteReportSchedule = () => mut((id: string) => api.del(`/pmo-reports/schedules/${id}`), 'reportSchedules');
export const useMetricDrill = (key: string) => q<Row>('metricDrill', `/pmo-reports/metrics/${encodeURIComponent(key)}/drill`, !!key);

export const useMilestones = () => q<{ items: Row[] }>('milestones', '/pmo-finance/payment-milestones');
export const useMilestoneAction = () =>
  mut((v: { id: string; action: string; reason: string }) =>
    api.post<Row>(`/pmo-finance/payment-milestones/${v.id}/${v.action}`, { body: { reason: v.reason } }), 'milestones');

export const useLaunchScenarios = () => q<Row>('launchScenarios', '/launch-scenarios');
export const useLaunchSave = () => mut((v: Row) => api.post<Row>('/launch-scenarios', { body: v }), 'launchScenarios');
export const useLaunchPromote = () => mut((v: { code: string; reason: string }) => api.post<Row>(`/launch-scenarios/${v.code}/promote`, { body: { reason: v.reason } }), 'launchScenarios');
export const useWaveReadiness = () => q<Row>('waveReadiness', '/launch-scenarios/wave-readiness');
export const useOrchestrationReadiness = (id: string) => q<Row>('orchReadiness', `/projects/${id}/orchestration-readiness`, !!id);

export const useActivationPacks = () => q<{ items: Row[]; runs: Row[] }>('activationPacks', '/settings/activation-packs');
export const useActivationPreview = (code: string) => q<Row>('activationPreview', `/settings/activation-packs/${code}/preview`, !!code);
export const useActivationApply = () => mut((v: { code: string; reason: string }) => api.post<Row>(`/settings/activation-packs/${v.code}/apply`, { body: { reason: v.reason } }), 'activationPacks');
export const useActivationUndo = () => mut((v: { id: string; reason: string }) => api.post<Row>(`/settings/activation-packs/runs/${v.id}/undo`, { body: { reason: v.reason } }), 'activationPacks');
export const useSettingsHealthStates = () => q<{ items: Row[] }>('healthStates', '/settings/health-states');
export const useSettingsHealthRun = () => mut(() => api.post<Row>('/settings/health-states/run', { body: {} }), 'healthStates');

export const useWbsTemplates = () => q<{ items: Row[] }>('wbsTemplates', '/pmo-wbs/templates');
export const useApplyWbsTemplate = () => mut((v: { site: string; template_code: string; reason: string }) =>
  api.post<Row>(`/pmo-wbs/${v.site}/apply-template`, { body: { template_code: v.template_code, reason: v.reason } }), 'wbsTemplates');

export const useContentLibrary = (kind = '') => q<{ items: Row[] }>('contentLibrary', `/pmo-register-templates/content${kind ? `?kind=${kind}` : ''}`);
export const useSaveContent = () => mut((v: Row) => api.post<Row>('/pmo-register-templates/content', { body: v }), 'contentLibrary');

export const useVendorSla = () => q<{ rules: Row[]; scorecards: Row[] }>('vendorSla', '/vendor-sla/rules');
export const useSaveVendorSla = () => mut((v: Row) => api.post<Row>('/vendor-sla/rules', { body: v }), 'vendorSla');
export const useGenerateScorecard = () => mut((v: Row) => api.post<Row>('/vendor-sla/scorecards/generate', { body: v }), 'vendorSla');
export const useGatePresets = () => q<{ items: Row[] }>('gatePresets', '/pmo/stage-gates/presets');

export const useDashboardEvm = () => q<Row>('dashboardEvm', '/settings/dashboard-evm');
export const useRegisterFold = () => q<Row>('registerFold', '/settings/register-fold');
export const useSpecialistSurfaces = () => q<Row>('specialistSurfaces', '/settings/specialist-surfaces');
export const useMyDayPmo = () => q<Row>('myDayPmo', '/me/day/pmo');

export const useSaveGateDefinition = () => mut((v: Row) => api.post<Row>('/pmo/stage-gates/definitions', { body: v }), 'gatePresets');
export const useMaturityAssessment = () => mut((v: Row) => api.post<Row>('/pmo/stage-gates/maturity/assessments', { body: v }), 'gatePresets');
export const useAssuranceAssess = () => mut((v: Row) => api.post<Row>('/pmo/stage-gates/assurance/assess', { body: v }), 'gatePresets');
export const useRiskResponses = (riskId: string) => q<{ items: Row[] }>('riskResponses', `/pmo/risks/${riskId}/responses`, !!riskId);
export const useAddRiskResponse = () => mut((v: { riskId: string; body: Row }) => api.post<Row>(`/pmo/risks/${v.riskId}/responses`, { body: v.body }), 'riskResponses');
export const useRiskAppetite = () => q<Row>('riskAppetite', '/pmo/risks/appetite');
export const useRiskAppetiteCheck = () => q<Row>('riskAppetiteCheck', '/pmo/risks/appetite/check');
export const useSaveRiskAppetite = () => mut((v: { kind: string; body: Row }) => api.post<Row>(`/pmo/risk-appetite/${v.kind}`, { body: v.body }), 'riskAppetite');
export const useExposureSnapshot = () => mut((v: Row) => api.post<Row>('/pmo/risks/exposure-snapshots', { body: v }), 'riskAppetite');
export const useCreateBenefitReview = () => mut((v: Row) => api.post<Row>('/pmo/benefit-reviews', { body: v }), 'myDayPmo');
export const usePmoRefs = () => q<Row>('pmoRefs', '/pmo-features/refs');
export const useChangeBoards = () => q<{ items: Row[] }>('changeBoards', '/pmo-features/change-boards');
export const useCreateChangeBoard = () => mut((v: Row) => api.post<Row>('/pmo-features/change-boards', { body: v }), 'changeBoards');

export const useQuorumPolicies = () => q<{ items: Row[] }>('quorumPolicies', '/approval-quorum/policies');
export const useSaveQuorumPolicy = () => mut((v: Row) => api.post<Row>('/approval-quorum/policies', { body: v }), 'quorumPolicies');
export const useCastVote = () => mut((v: Row) => api.post<Row>('/approval-quorum/votes', { body: v }), 'quorumPolicies');
export const useEvaluateQuorum = () => mut((v: Row) => api.post<Row>('/approval-quorum/evaluate', { body: v }), 'quorumPolicies');
export const useCopyProjectPreview = () => mut((v: Row) => api.post<Row>('/pmo/plc/project-copy/preview', { body: v }), 'wbsTemplates');
export const useCopyProjectApprove = () => mut((v: Row) => api.post<Row>('/pmo/plc/project-copy/approve', { body: v }), 'wbsTemplates');
export const useFacRetention = () => q<Row>('facRetention', '/om/fac');
export const useLabelGaps = () => q<{ items: Row[] }>('labelGaps', '/settings/label-gaps');
export const useEnginePaths = () => q<{ items: Row[] }>('enginePaths', '/settings/system-values/engines');
export const useCreateSigningKey = () => mut((reason: string) => api.post<Row>('/settings/system-values/signing-key', { body: { reason } }), 'enginePaths');
