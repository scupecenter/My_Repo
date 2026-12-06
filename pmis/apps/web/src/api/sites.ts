import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { api, ApiError } from './client';
import type { MatrixSimulation, Comment, CountedPage, DocumentFile, Group, Matrix, MatrixCoverage, MatrixPatch, Page, Region, Role, SiteDetail, SiteImportStatus, SiteWeeklyStatusDraft, SiteWorkflowLocksResult, SiteDraft, SiteDraftInput, SiteListItem, SiteTasks, Stream, ViewRef, TaskDetail, TaskEntryPatch, TaskSummary, TransitionResult, UserPickerItem, WorkflowStep } from './types';

export type SiteFilters = { q: string; region_id: string; scenario: string; overall_status: string; stage_code: string; stream?: string; view?: string; bucket?: string; coordinates?: string;
  /** 0.15.4: locked / open */ workflow_locks?: string; /** 0.15.4: with / without */ data_gaps?: string;
  /** 0.15.31 (F3): the AND/OR filter tree as JSON, compiled by the server */ filter?: string;
  /** 0.15.33 (audit E section 2): the sites a dashboard card counts: its derived status or the milestone reached, as of ref_date */
  dashboard_status?: string; milestone_reached?: string; ref_date?: string; cluster_code?: string };

/** 0.15.4 (migration 0085): switch the workflow locks of one site, of a selection, or of every site of a Master import run or a batch (reason, step-up). */
export type LocksTarget = { site_id: string } | { site_ids: string[] } | { master_run_id: string } | { import_batch_id: string };
/** Contract 0.15.839: move the planned date of a milestone (a Change Control draft; the date moves on the final approval). */
export interface MilestoneDateProposal { record_id: string; change_id: string; stage_code: string; old_date?: string | null; new_date: string }
export function useProposeMilestoneDate(siteId: string) {
  const qc = useQueryClient();
  return useMutation<MilestoneDateProposal, ApiError, { stage_code: string; new_date: string; reason: string }>({
    mutationFn: (body) => api.post<MilestoneDateProposal>(`/sites/${siteId}/date-proposals`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['change-control'] }); },
  });
}

/** Contract 0.15.2740 (migration 2740): the stage links drawn on the Gantt of a site, and the proposal that adds or removes one (a Change Control draft; the link changes on the final approval). */
export interface SiteStageLink { from_code: string; to_code: string; dep_type?: 'FS' | 'SS' | 'FF' | 'SF'; lag_days?: number; created_at?: string }
export interface StageLinkProposal { record_id: string; change_id: string; from_code: string; to_code: string; action: 'add' | 'remove' }
export const useSiteStageLinks = (siteId: string | undefined) =>
  useQuery({ queryKey: ['site-stage-links', siteId], enabled: !!siteId, queryFn: () => api.get<{ items: SiteStageLink[] }>(`/sites/${siteId}/stage-links`).then((r) => r.items) });
export function useProposeStageLink(siteId: string | undefined) {
  const qc = useQueryClient();
  return useMutation<StageLinkProposal, ApiError, { from_code: string; to_code: string; action: 'add' | 'remove'; reason: string }>({
    mutationFn: (body) => api.post<StageLinkProposal>(`/sites/${siteId}/stage-link-proposals`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['change-control'] }); },
  });
}

export function useSetWorkflowLocks() {
  const qc = useQueryClient();
  return useMutation<SiteWorkflowLocksResult, ApiError, { target: LocksTarget; locked: boolean; reason: string }>({
    mutationFn: ({ target, locked, reason }) => ('site_id' in target
      ? api.put<SiteWorkflowLocksResult>(`/sites/${target.site_id}/workflow-locks`, { body: { locked, reason } })
      : api.post<SiteWorkflowLocksResult>('/sites/workflow-locks', { body: { locked, reason, ...target } })),
    onSettled: () => { for (const k of ['site', 'sites', 'site-tasks', 'import-sites']) void qc.invalidateQueries({ queryKey: [k] }); },
  });
}

/** 0.15.4: the status of every site of a Master import run or of an import batch, with its warnings and data gaps. */
export const useImportSites = (source: 'run' | 'batch', id: string, gapsOnly: boolean, enabled = true) =>
  useQuery({ queryKey: ['import-sites', source, id, gapsOnly], enabled: enabled && !!id,
    queryFn: () => api.get<Page<SiteImportStatus>>(source === 'run' ? `/master-import/runs/${id}/sites` : `/import-batches/${id}/sites`, { query: { limit: 200, ...(gapsOnly ? { gaps: 'only' } : {}) } }) });

/** N-044: a region choice of a scope picker, with the number of sites it holds (the sites the viewer can see). */
export const regionChoice = (r: Region, ar: boolean, t: TFunction): [number, string] => [r.id, `${(ar && r.name_ar) || r.name_en} (${t('regions.sites_count', { count: r.site_count ?? 0 })})`];
export const useRegions = () => useQuery({ queryKey: ['regions'], staleTime: Infinity, queryFn: () => api.get<{ items: Region[] }>('/regions').then((r) => r.items) });

/** `stream` set = `GET /sites?stream=X` (each site's status in that stream only; sites where it does not apply are left out by the server). */
export const useSites = (f: SiteFilters, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['sites', f], initialPageParam: '' as string, placeholderData: keepPreviousData, enabled,
    queryFn: ({ pageParam }) => api.get<CountedPage<SiteListItem>>('/sites', { query: { ...f, limit: 100, cursor: pageParam } }),
    getNextPageParam: (last) => last.page.next_cursor ?? undefined,
  });

/** W8 item 6: only the counts and the pasted-list result of `GET /sites` for the same filters (one row), for the layouts that do not load the list (map, board). */
export const useSiteCounts = (f: SiteFilters, enabled = true) =>
  useQuery({ queryKey: ['sites', 'counts', f], enabled, placeholderData: keepPreviousData,
    queryFn: () => api.get<CountedPage<SiteListItem>>('/sites', { query: { ...f, limit: 1 } }).then((r) => ({ total: r.counts?.total ?? r.page.total, filtered: r.counts?.filtered ?? r.page.total, search: r.search })) });

/** The streams of the workflow version, read from the first site (one tiny call); the tabs fall back to the seed list. */
const useFirstSite = <T,>(select: (s: SiteListItem | undefined) => T) =>
  useQuery({ queryKey: ['streams'], staleTime: 300_000, queryFn: () => api.get<Page<SiteListItem>>('/sites', { query: { limit: 1 } }).then((r) => r.items[0] ?? null), select: (s) => select(s ?? undefined) });
export const useStreams = () => useFirstSite((s) => s?.streams as Stream[] | undefined);
/** The stage codes of the workflow (the rail of the first site), for the stage filter of the menu lists that do not load the site list. */
export const useStageCodes = () => useFirstSite((s) => s?.rail.map((r) => r.code) ?? []);
/** The view tabs (0.4.7), from the same call. */
export const useViews = () => useFirstSite((s) => s?.views as ViewRef[] | undefined);

export const useSite = (id: string) => useQuery({ queryKey: ['site', id], queryFn: () => api.get<SiteDetail>(`/sites/${id}`) });
/** `filter` (W8): the + Filter tree of the site's task list, compiled by the server against the `site-tasks` whitelist. */
export const useSiteTasks = (id: string, stream?: string | null, enabled = true, view?: string | null, filter?: string | null) =>
  useQuery({ queryKey: ['site-tasks', id, stream ?? '', view ?? '', filter ?? ''], enabled, placeholderData: keepPreviousData, queryFn: () => api.get<SiteTasks>(`/sites/${id}/tasks`, { query: { stream, view, ...(filter ? { filter } : {}) } }) });
export const useHistory = (id: string) => useQuery({ queryKey: ['task-history', id], queryFn: () => api.get<Page<WorkflowStep>>(`/tasks/${id}/history`) });
export const useComments = (id: string) => useQuery({ queryKey: ['task-comments', id], queryFn: () => api.get<Page<Comment>>(`/tasks/${id}/comments`) });

const settleTask = (qc: QueryClient, siteId?: string) => {
  for (const k of ['site-tasks', 'site', 'task', 'task-history', 'task-comments', 'approvals', 'my-work', 'sites']) void qc.invalidateQueries({ queryKey: siteId && k === 'site-tasks' ? [k, siteId] : [k] });
};

/** Replace one task inside every cached grid of the site (all streams); returns a rollback. */
function patchGrid(qc: QueryClient, siteId: string, id: string, fn: (t: TaskSummary) => TaskSummary) {
  const before = qc.getQueriesData<SiteTasks>({ queryKey: ['site-tasks', siteId] });
  for (const [key, data] of before) if (data) qc.setQueryData<SiteTasks>(key, { ...data, stages: data.stages.map((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? fn(t) : t)) })) });
  return () => before.forEach(([key, data]) => qc.setQueryData(key, data));
}

/** Same for the task drawer's cache (`['task', id]`). */
function patchDetail(qc: QueryClient, id: string, fn: (t: TaskDetail) => TaskDetail) {
  const before = qc.getQueryData<TaskDetail>(['task', id]);
  if (before) qc.setQueryData<TaskDetail>(['task', id], fn(before));
  return () => qc.setQueryData(['task', id], before);
}

const both = (...r: Array<() => void>) => () => r.forEach((f) => f());

/** Inline date edit and drawer save: the screen shows the new values at once and rolls back when the server refuses. */
export function useDatePatch(siteId: string) {
  const qc = useQueryClient();
  return useMutation<TaskDetail, ApiError, { task: TaskSummary; patch: TaskEntryPatch }, { rollback: () => void }>({
    mutationFn: ({ task, patch }) => api.patch(`/tasks/${task.id}`, { version: task.version, body: patch }),
    onMutate: async ({ task, patch }) => {
      await qc.cancelQueries({ queryKey: ['site-tasks', siteId] });
      await qc.cancelQueries({ queryKey: ['task', task.id] });
      return { rollback: both(patchGrid(qc, siteId, task.id, (t) => ({ ...t, ...(patch as Partial<TaskSummary>) })), patchDetail(qc, task.id, (t) => ({ ...t, ...(patch as Partial<TaskDetail>) }))) };
    },
    onSuccess: (d) => qc.setQueryData(['task', d.id], d),
    onError: (_e, _v, ctx) => ctx?.rollback(),
    onSettled: () => settleTask(qc, siteId),
  });
}
export const useTaskSave = useDatePatch;

export type TaskOp = 'start' | 'submit' | 'review' | 'approve' | 'reject' | 'claim' | 'release';
const NEXT: Record<TaskOp, Partial<TaskSummary>> = { start: { state: 'entry' }, submit: { state: 'in_review' }, review: { state: 'in_approval' }, approve: { state: 'approved' }, reject: { state: 'entry' }, claim: {}, release: {} };

export function useTaskOp(siteId: string) {
  const qc = useQueryClient();
  return useMutation<TransitionResult, ApiError, { task: TaskSummary; op: TaskOp; note?: string }, { rollback: () => void }>({
    // claim and release take no body; the others send `{ note }` (start: `{}`); If-Match is the task version
    mutationFn: ({ task, op, note }) =>
      api.post(`/tasks/${task.id}/${op}`, { version: task.version, ...(op === 'claim' || op === 'release' ? {} : { body: op === 'start' ? {} : { note } }) }),
    onMutate: async ({ task, op }) => {
      await qc.cancelQueries({ queryKey: ['site-tasks', siteId] });
      await qc.cancelQueries({ queryKey: ['task', task.id] });
      const me = qc.getQueryData<{ user?: { id: string; display_name: string; employee_id?: string | null } }>(['session'])?.user;
      const ball = (t: TaskSummary): Partial<TaskSummary> =>
        op === 'claim' && me && t.ball_in_court ? { ball_in_court: { ...t.ball_in_court, claimed_by: me as never } } : op === 'release' && t.ball_in_court ? { ball_in_court: { ...t.ball_in_court, claimed_by: undefined } } : {};
      return {
        rollback: both(
          patchGrid(qc, siteId, task.id, (t) => ({ ...t, ...NEXT[op], ...ball(t) })),
          // the buttons go away at once, so a second click cannot send a stale version
          patchDetail(qc, task.id, (t) => ({ ...t, ...NEXT[op], ...ball(t), allowed_actions: t.allowed_actions.filter((a) => a.action === 'comment') })),
        ),
      };
    },
    onSuccess: (r) => qc.setQueryData(['task', r.task.id], r.task),
    onError: (_e, _v, ctx) => ctx?.rollback(),
    onSettled: () => settleTask(qc, siteId),
  });
}

export function useUpload(task: TaskDetail) {
  const qc = useQueryClient();
  return useMutation<DocumentFile, ApiError, { slotId: string; file: File }, { before?: TaskDetail }>({
    mutationFn: ({ slotId, file }) => { const f = new FormData(); f.append('file', file); return api.post(`/tasks/${task.id}/slots/${slotId}/files`, { body: f }); },
    onMutate: async ({ slotId, file }) => {
      await qc.cancelQueries({ queryKey: ['task', task.id] });
      const before = qc.getQueryData<TaskDetail>(['task', task.id]);
      if (before) qc.setQueryData<TaskDetail>(['task', task.id], { ...before, slots: before.slots.map((s) => (s.id === slotId ? { ...s, status: 'uploaded', files: [...s.files, { id: 'pending', file_group_id: 'pending', version: 1, is_current: true, original_name: file.name, download_name: file.name, size_bytes: file.size, uploaded_at: new Date().toISOString() }] } : s)) });
      return { before };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(['task', task.id], ctx?.before),
    onSettled: () => settleTask(qc, task.site_id),
  });
}

export function useAddComment(taskId: string) {
  const qc = useQueryClient();
  // `mention_user_ids` is optional (X3); the server also reads @1234 tokens in the text and keeps only the people who can read the task.
  return useMutation<Comment, ApiError, { body: string; mention_user_ids?: string[]; parent_id?: string; cell_key?: string }>({ mutationFn: (b) => api.post<Comment>(`/tasks/${taskId}/comments`, { body: b }), onSuccess: () => qc.invalidateQueries({ queryKey: ['task-comments', taskId] }) });
}

// 0.15.94: Responsibility Matrix coverage (Settings > Workflow > Matrix coverage)
/** 0.15.100: "who approves?" for a site and a stage task or a register. Read only; runs when the three inputs are chosen. */
export const useMatrixSimulation = (siteId: string, kind: 'task' | 'register', code: string) => useQuery({
  queryKey: ['matrixSimulate', siteId, kind, code], enabled: !!siteId && !!code,
  queryFn: () => api.get<MatrixSimulation>('/matrix/simulate', { query: { site_id: siteId, kind, code } }),
});
export const useMatrixCoverage = () => useQuery({ queryKey: ['matrixCoverage'], queryFn: () => api.get<MatrixCoverage>('/matrix/coverage') });
export const useMatrix = () => useQuery({ queryKey: ['matrix'], queryFn: async () => ({ ...(await api.get<Matrix>('/matrix')) }) });
/** The matrix with the override cells of one region (and the task overrides): what the screen lists so an override can be deleted (Q86). */
export const useMatrixOverrides = (regionId: number | null) => useQuery({
  queryKey: ['matrix', 'overrides', regionId ?? 'tasks'],
  queryFn: () => api.get<Matrix>('/matrix', { query: regionId ? { region_id: regionId } : undefined }),
});
/** Deletes a region or task override cell; the row default applies again (Q86). Step-up, If-Match (the matrix revision) and a reason. */
export function useDeleteMatrixCell() {
  const qc = useQueryClient();
  return useMutation<Matrix, ApiError, { version: number; cellId: string; reason: string }>({
    mutationFn: ({ version, cellId, reason }) => api.del(`/matrix/cells/${cellId}`, { version, query: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['matrix'] }); void qc.invalidateQueries({ queryKey: ['site-tasks'] }); },
  });
}
export const useRoles = () => useQuery({ queryKey: ['roles'], staleTime: 300_000, queryFn: () => api.get<{ items: Role[] }>('/roles').then((r) => r.items) });
export const useGroups = () => useQuery({ queryKey: ['groups'], staleTime: 300_000, queryFn: () => api.get<Page<Group>>('/groups').then((r) => r.items) });
export const usePicker = (q: string) => useQuery({ queryKey: ['picker', q], enabled: q.trim().length >= 2, queryFn: () => api.get<Page<UserPickerItem>>('/users/picker', { query: { q: q.trim() } }).then((r) => r.items) });

/** Publish: the screen already shows the draft, so the cache switches at once and returns on failure (If-Match = matrix revision). */
export function usePublishMatrix() {
  const qc = useQueryClient();
  return useMutation<Matrix, ApiError, { matrix: Matrix; patch: MatrixPatch; draft: Matrix }, { before?: Matrix }>({
    mutationFn: ({ matrix, patch }) => api.patch('/matrix', { version: matrix.version, body: patch }),
    onMutate: ({ draft }) => { const before = qc.getQueryData<Matrix>(['matrix']); qc.setQueryData(['matrix'], draft); return { before }; },
    onError: (_e, _v, ctx) => qc.setQueryData(['matrix'], ctx?.before),
    onSuccess: (m) => qc.setQueryData(['matrix'], m),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['matrix'] }); void qc.invalidateQueries({ queryKey: ['site-tasks'] }); },
  });
}

// ---- Site creation (contract 0.14.0, Q460): a draft by L1, sent to L2, who approves (step-up) or returns it with a note. A site exists only after L2 approves.
export type SiteDraftFilters = { status?: string; mine?: boolean; waiting_for_me?: boolean; q?: string };
export const useSiteDrafts = (f: SiteDraftFilters = {}) =>
  useQuery({ queryKey: ['site-drafts', f], queryFn: () => api.get<Page<SiteDraft>>('/site-drafts', { query: { ...f, limit: 100 } }) });
const settleDrafts = (qc: QueryClient) => { void qc.invalidateQueries({ queryKey: ['site-drafts'] }); void qc.invalidateQueries({ queryKey: ['sites'] }); };
export function useCreateSiteDraft() {
  const qc = useQueryClient();
  return useMutation<SiteDraft, ApiError, SiteDraftInput>({ mutationFn: (body) => api.post<SiteDraft>('/sites', { body }), onSettled: () => settleDrafts(qc) });
}
export function useUpdateSiteDraft() {
  const qc = useQueryClient();
  return useMutation<SiteDraft, ApiError, { draft: SiteDraft; body: SiteDraftInput }>({ mutationFn: ({ draft, body }) => api.patch<SiteDraft>(`/site-drafts/${draft.id}`, { version: draft.version, body }), onSettled: () => settleDrafts(qc) });
}
export function useSubmitSiteDraft() {
  const qc = useQueryClient();
  return useMutation<SiteDraft, ApiError, SiteDraft>({ mutationFn: (d) => api.post<SiteDraft>(`/site-drafts/${d.id}/submit`, { version: d.version }), onSettled: () => settleDrafts(qc) });
}
export function useDiscardSiteDraft() {
  const qc = useQueryClient();
  return useMutation<SiteDraft, ApiError, SiteDraft>({ mutationFn: (d) => api.del<SiteDraft>(`/site-drafts/${d.id}`, { version: d.version }), onSettled: () => settleDrafts(qc) });
}
export function useDecideSiteDraft() {
  const qc = useQueryClient();
  return useMutation<SiteDraft, ApiError, { draft: SiteDraft; action: 'approve' | 'reject'; note?: string }>({
    mutationFn: ({ draft, action, note }) => api.post<SiteDraft>(`/site-drafts/${draft.id}/decide`, { version: draft.version, body: { action, ...(note ? { note } : {}) } }),
    onSettled: () => settleDrafts(qc),
  });
}

/** 0.15.825 (B5): the assembled weekly status draft of one site (read only; nothing is stored or sent). */
export const useSiteWeeklyDraft = (siteId: string, enabled = true) =>
  useQuery({ queryKey: ['site-weekly-draft', siteId], enabled: enabled && !!siteId,
    queryFn: () => api.get<SiteWeeklyStatusDraft>(`/sites/${siteId}/weekly-status-draft`) });
