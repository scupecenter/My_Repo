import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type Dashboard = S['Dashboard'];
export type DashboardMilestone = S['DashboardMilestone'];
export type DashboardStream = S['DashboardStream'];
export type DashboardRegion = S['DashboardRegion'];
export type ManualItemList = S['ManualItemList'];
export type ManualItem = S['ManualItem'];
export type ManualItemValue = S['ManualItemValue'];
export type DelayPeriodList = S['DelayPeriodList'];
export type DelayPeriod = S['DelayPeriod'];
export type DelayParty = S['DelayParty'];
export type SnapshotKind = S['SnapshotKind'];
export type PipelineVariant = S['PipelineVariant'];
export type ManualPlanPoint = S['ManualPlanPoint'];
export type ManualPlan = S['ManualPlan'];

/** The query of `GET /dashboard` (contract 0.7.2; `view` 0.11.0). Empty values are not sent. */
export interface DashboardQuery {
  ref_date?: string;
  region_id?: string;
  cluster_code?: string;
  scenario?: string;
  stream?: string;
  view?: string;
  /** 0.15.368: the phase quick filter (comma-separated values of filters.phases); only narrows, like the filter tree */
  project_phase?: string;
  /** 0.15.45: the unified filter tree (JSON of the sites tree, screen `dashboard`), applied by every dashboard endpoint beside the other filters */
  filter?: string;
  /** DB-P6 (0.15.1077): only these sections of the dashboard (comma list); meta, basis and filters always come back */
  parts?: string;
}

export type ExportFormat = 'xlsx' | 'csv';

const clean = (q: DashboardQuery): Record<string, string> => Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) as Record<string, string>;

export const useDashboard = (q: DashboardQuery, enabled = true) =>
  useQuery({
    queryKey: ['dashboard', clean(q)],
    enabled,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Dashboard>('/dashboard', { query: clean(q) }),
  });

/** DB-P6: the sections of `GET /dashboard` the page asks for in two steps: the first screen (headline, pipeline, streams), then the rest. */
export const DASH_FIRST_PARTS = ['headline', 'pipeline', 'streams'] as const;
export const DASH_REST_PARTS = ['sla', 'gates', 'issues', 'health', 'delay', 'regions'] as const;
export type DashPart = (typeof DASH_FIRST_PARTS)[number] | (typeof DASH_REST_PARTS)[number];

/**
 * DB-P6: the dashboard in two steps. The first query asks for the first screen, the second (started when the first has an answer) for the rest; the answers are
 * merged into one `Dashboard`. `has(part)` says whether a section is really there, so a card shows its skeleton, never a zero, until its data has come. When a
 * step fails (for example a server that does not know `parts`), the full payload is read instead and every section counts as loaded.
 */
export function useDashboardStaged(q: DashboardQuery, enabled = true) {
  const first = useDashboard({ ...q, parts: DASH_FIRST_PARTS.join(',') }, enabled);
  const rest = useDashboard({ ...q, parts: DASH_REST_PARTS.join(',') }, enabled && !!first.data && !first.isPlaceholderData);
  // a refusal (no access) is shown as it is; any other failure of a step reads the full payload
  const refused = (e: unknown): boolean => { const c = (e as { status?: number } | null)?.status; return c === 401 || c === 403; };
  const failed = ((first.isError && !first.data) || (rest.isError && !rest.data)) && !refused(first.error) && !refused(rest.error);
  const full = useDashboard({ ...q, parts: '' }, enabled && failed);
  if (failed) return { data: full.data, has: (p: DashPart): boolean => !!full.data && p.length > 0, query: full, staged: false };
  // while the answer of the first step is still the earlier filter's (kept on screen), the rest of that earlier filter goes with it; a rest that is
  // older than the first step is not shown, so two filters are never mixed on one page
  const restOk = !!rest.data && (first.isPlaceholderData ? rest.isPlaceholderData : !rest.isPlaceholderData);
  const data = first.data ? ({ ...first.data, ...(restOk ? rest.data : {}) } as Dashboard) : undefined;
  const has = (p: DashPart): boolean => ((DASH_FIRST_PARTS as readonly string[]).includes(p) ? !!first.data : restOk);
  return { data, has, query: first, staged: true };
}

/** Downloads exactly the view on screen (`GET /dashboard/export`, needs the export right; the server audits it). Excel by default (Q127), CSV as an option. */
export const downloadDashboard = (q: DashboardQuery, format: ExportFormat = 'xlsx') => downloadFile('/dashboard/export', { ...clean(q), format });

// ---------------------------------------------------------------- 0.15.16: the F13 sections (risk matrix, data quality, swap and relocation, decisions)
export type DashboardExtras = S['DashboardExtras'];
export type DashboardRiskItem = S['DashboardRiskItem'];
/** Read only. The same region, cluster and scenario filters as the dashboard; the sections are not dated. */
export const useDashboardExtras = (q: DashboardQuery, enabled = true) => {
  const query = clean({ region_id: q.region_id, cluster_code: q.cluster_code, scenario: q.scenario, project_phase: q.project_phase, filter: q.filter });
  return useQuery({
    queryKey: ['dashboard-extras', query],
    staleTime: 30_000,
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => api.get<DashboardExtras>('/dashboard/extras', { query }),
  });
};

// ---------------------------------------------------------------- 0.15.98: the follow-up sections (procurement and materials)
export type DashboardOps = S['DashboardOps'];
/** Read only. The same region filter and unified filter tree as the dashboard extras. */
export const useDashboardOps = (q: DashboardQuery, enabled = true) => {
  const query = clean({ region_id: q.region_id, project_phase: q.project_phase, filter: q.filter });
  return useQuery({
    queryKey: ['dashboard-ops', query],
    staleTime: 30_000,
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => api.get<DashboardOps>('/dashboard/ops', { query }),
  });
};

// ---------------------------------------------------------------- 0.7.2: the saved weekly Project Status snapshots (the S-curve card, dashboard proposals item 2)
export type ProjectStatusSnapshot = S['ProjectStatusSnapshot'];
type PageEnvelope = { page?: { limit: number; next_cursor: string | null; total?: number } };
/** Read only. The frozen weekly values (actual %, planned %, plan index), never recomputed; needs `dashboard.view`. */
export const useProjectStatusSnapshots = (enabled = true) =>
  useQuery({
    queryKey: ['project-status-snapshots'],
    staleTime: 60_000,
    enabled,
    queryFn: () => api.get<PageEnvelope & { items?: ProjectStatusSnapshot[] }>('/project-status/snapshots'),
  });

// ---------------------------------------------------------------- 0.15.368: Project Status grouped by phase (the phase quick filter and tree still apply)
export type ProjectStatus = S['ProjectStatus'];
export const useProjectStatusByPhase = (q: DashboardQuery, enabled = true) => {
  const query = clean({ group_by: 'phase', region_id: q.region_id, project_phase: q.project_phase, filter: q.filter } as Record<string, string>);
  return useQuery({
    queryKey: ['project-status-by-phase', query],
    staleTime: 30_000,
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => api.get<ProjectStatus>('/project-status', { query }),
  });
};

// ---------------------------------------------------------------- 0.14.5: the site map (OV-12, SC-10)
export type SiteMap = S['SiteMap'];
export type SiteMapItem = S['SiteMapItem'];
/** The sites of the map: the caller's dashboard.view regions that are also sites.view regions. Filters are applied in the browser (lib/siteMap). */
export const useSiteMap = (enabled = true, filter = '') =>
  useQuery({ queryKey: ['dashboard-site-map', filter], staleTime: 60_000, enabled, queryFn: () => api.get<SiteMap>('/dashboard/site-map', { query: filter ? { filter } : {} }) });

// ---------------------------------------------------------------- 0.15.803: the activity heat calendar (item 9)
export type ActivityCalendar = S['ActivityCalendar'];
export const useActivityCalendar = (enabled = true) =>
  useQuery({ queryKey: ['dashboard-activity-calendar'], staleTime: 60_000, enabled, queryFn: () => api.get<ActivityCalendar>('/dashboard/activity-calendar') });

// ---------------------------------------------------------------- 0.15.804: the sparklines (item 10)
export type Sparklines = S['Sparklines'];
export const useSparklines = (enabled = true) =>
  useQuery({ queryKey: ['dashboard-sparklines'], staleTime: 60_000, enabled, queryFn: () => api.get<Sparklines>('/dashboard/sparklines') });

// ---------------------------------------------------------------- 0.15.1070: the alerts strip (FINAL-D3)
export type AlertsStrip = S['AlertsStrip'];
export const useAlertsStrip = (enabled = true) =>
  useQuery({ queryKey: ['dashboard-alerts-strip'], staleTime: 60_000, enabled, queryFn: () => api.get<AlertsStrip>('/dashboard/alerts-strip') });

// ---------------------------------------------------------------- Q118: manual percentage of the central Project Status items
export const useManualItems = () =>
  useQuery({ queryKey: ['manual-items'], queryFn: () => api.get<ManualItemList>('/project-status/manual-items') });

export function useAddManualValue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, ...body }: { code: string; value_pct: number; effective_date: string; reason: string; source: string }) =>
      api.post<ManualItemValue>(`/project-status/manual-items/${encodeURIComponent(code)}/values`, { body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['manual-items'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

// ---------------------------------------------------------------- Q177: the plan of a central item (points, or a target date with an optional start)
export function useSetManualPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, ...body }: { code: string; reason: string; source: string } & ({ points: ManualPlanPoint[] } | { target_date: string; start_date?: string })) =>
      api.post<ManualPlan>(`/project-status/manual-items/${encodeURIComponent(code)}/plan`, { body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['manual-items'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

// ---------------------------------------------------------------- Q116: the pipeline style (A rings, B flat track)
export function useSetPipelineVariant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { variant: PipelineVariant; reason: string }) => api.put<{ variant: PipelineVariant }>('/dashboard/pipeline-variant', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dashboard'] }),
  });
}

// ---------------------------------------------------------------- Q122: delay attribution periods of a task
export const useDelayPeriods = (taskId: string) =>
  useQuery({ queryKey: ['delay-periods', taskId], queryFn: () => api.get<DelayPeriodList>(`/tasks/${taskId}/delay-periods`) });

export function useAddDelayPeriod(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { from_date: string; to_date: string; party: DelayParty; external_party_id?: string | null; reason: string; evidence?: string | null }) =>
      api.post<DelayPeriod>(`/tasks/${taskId}/delay-periods`, { body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['delay-periods', taskId] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useVoidDelayPeriod(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<DelayPeriod>(`/tasks/${taskId}/delay-periods/${id}/void`, { body: { reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['delay-periods', taskId] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

/** Q182, Q184: approve or reject a proposed period (never one's own; a rejection needs a note; a contractor or external one needs its party). */

// ---------------------------------------------------------------- 0.15.593: warehouse stock card
export type DashboardWarehouseStock = S['DashboardWarehouseStock'];
/** Read only. Flows (received, issued, returned) are for the period; on hand and available are today's figures. */
export const useDashboardWarehouseStock = (from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: ['dashboard-warehouse-stock', from, to],
    staleTime: 60_000,
    enabled,
    retry: false,
    queryFn: () => api.get<DashboardWarehouseStock>('/dashboard/warehouse-stock', { query: { from, to } }),
  });
export function useDecideDelayPeriod(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; decision: 'approve' | 'reject'; note?: string | null; external_party_id?: string | null }) =>
      api.post<DelayPeriod>(`/tasks/${taskId}/delay-periods/${id}/decision`, { body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['delay-periods', taskId] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

// ---------------------------------------------------------------- 0.15.869: weekly trend of issues opened against closed
export type IssuesTrend = S['IssuesTrend'];
/** Read only; the caller's issues regions apply on the server. */
export const useIssuesTrend = (weeks = 12, enabled = true) =>
  useQuery({
    queryKey: ['dashboard-issues-trend', weeks],
    staleTime: 60_000,
    enabled,
    queryFn: () => api.get<IssuesTrend>('/dashboard/issues-trend', { query: { weeks } }),
  });

// ---------------------------------------------------------------- 0.15.896: the On-Air board of the regions (N-115), read only
export type OnAirBoard = S['OnAirBoard'];
/** The caller's sites regions apply on the server. */
export const useOnAirBoard = (enabled = true) =>
  useQuery({
    queryKey: ['dashboard-on-air-board'],
    staleTime: 60_000,
    enabled,
    queryFn: () => api.get<OnAirBoard>('/dashboard/on-air-board'),
  });
