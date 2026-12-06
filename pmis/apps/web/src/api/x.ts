import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { AssignedComment, AssignedCommentList, AssignedCommentSettings, BlockedBy, Comment, CommentThreadSettings, Follow, Notification, Page, RegionHealthBoard, StateDurationsReport, StatusHealth, StatusUpdate, StatusUpdateInput, TaskTimeInState, TimeInStateReport, Workload } from './types';

/** Hooks of the phase 4b features X1 to X7 (contract 0.4.10 and 0.7.1). The server decides what a caller may see; nothing here widens it. */

// ---------------------------------------------------------------------------------------------------------------- X1 inbox
export type InboxFilter = { unread: boolean; snoozed: 'hide' | 'only' | 'include'; kind: string };
export type InboxPage = Page<Notification> & { unread_count: number };

export const useInbox = (f: InboxFilter) =>
  useInfiniteQuery({
    queryKey: ['notifications', 'inbox', f], initialPageParam: '' as string,
    queryFn: ({ pageParam }) => api.get<InboxPage>('/notifications', { query: { unread_only: f.unread || undefined, snoozed: f.snoozed, kind: f.kind || undefined, limit: 30, cursor: pageParam } }),
    getNextPageParam: (last) => last.page.next_cursor ?? undefined,
  });

export function useNotificationOps() {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: ['notifications'] });
  return {
    mark: useMutation<Notification, ApiError, { id: string; read: boolean }>({ mutationFn: ({ id, read }) => api.post(`/notifications/${id}/${read ? 'read' : 'unread'}`), onSuccess: settle }),
    snooze: useMutation<Notification, ApiError, { id: string; until: string | null }>({ mutationFn: ({ id, until }) => api.post(`/notifications/${id}/snooze`, { body: { until } }), onSuccess: settle }),
    readAll: useMutation<void, ApiError, void>({ mutationFn: () => api.post<void>('/notifications/read-all'), onSuccess: settle }),
  };
}

// ---------------------------------------------------------------------------------------------------------------- X2 follow
export const useFollows = () => useQuery({ queryKey: ['follows'], queryFn: () => api.get<{ items: Follow[] }>('/me/follows').then((r) => r.items) });

export type FollowTarget = { kind: 'site'; id: string } | { kind: 'record'; key: string; id: string };
const followPath = (t: FollowTarget) => (t.kind === 'site' ? `/sites/${t.id}/follow` : `/registers/${t.key}/records/${t.id}/follow`);
export function useFollowToggle() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { target: FollowTarget; follow: boolean }>({
    mutationFn: ({ target, follow }) => (follow ? api.put(followPath(target)) : api.del<void>(followPath(target))),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['follows'] }),
  });
}

// ---------------------------------------------------------------------------------------------------------------- X3 register comments
export const useRegisterComments = (key: string, id: string, enabled = true) =>
  useQuery({ queryKey: ['register-comments', key, id], enabled, queryFn: () => api.get<Page<Comment>>(`/registers/${key}/records/${id}/comments`) });
export function useAddRegisterComment(key: string, id: string) {
  const qc = useQueryClient();
  return useMutation<Comment, ApiError, { body: string; mention_user_ids?: string[]; parent_id?: string; cell_key?: string; assignee_id?: string; assignment_due_on?: string }>({
    mutationFn: (b) => api.post<Comment>(`/registers/${key}/records/${id}/comments`, { body: b }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['register-comments', key, id] }),
  });
}

// ---------------------------------------------------------------------------------------------------------------- PM item 18 (0.15.247): reactions and resolved flag on any comment
export function useCommentReaction(queryKey: unknown[]) {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { commentId: string; emoji: string; on: boolean }>({
    mutationFn: ({ commentId, emoji, on }) => {
      const url = `/comments/${commentId}/reactions`;
      return on ? api.put<void>(url, { body: { emoji } }) : api.del<void>(url, { body: { emoji } });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey }),
  });
}
/** 0.15.833 (migration 0833, N-062): the switch of replies and field comments (Settings > Notifications > Comment threads). On by default. */
export const useCommentThreadSettings = () => useQuery({ queryKey: ['comment-thread-settings'], queryFn: () => api.get<CommentThreadSettings>('/settings/comment-threads'), staleTime: 60_000 });
export function useSetCommentThreadSettings() {
  const qc = useQueryClient();
  return useMutation<CommentThreadSettings, ApiError, { version: number; enabled: boolean; notify_parent_author: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/comment-threads', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['comment-thread-settings'] }),
  });
}
/** 0.15.4286 (migration 4286, FT-38): assigned comments. The switch (Settings > Alerts > Assigned comments), assign/unassign, done/reopen and the my-assigned list. */
export const useAssignedCommentSettings = () => useQuery({ queryKey: ['assigned-comment-settings'], queryFn: () => api.get<AssignedCommentSettings>('/settings/comments/assigned'), staleTime: 60_000 });
export function useSetAssignedCommentSettings() {
  const qc = useQueryClient();
  return useMutation<AssignedCommentSettings, ApiError, { version: number; enabled: boolean; notify_assignee: boolean; require_due_date: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/comments/assigned', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['assigned-comment-settings'] }),
  });
}
export const useAssignedComments = (scope: 'mine' | 'by_me', status: 'open' | 'done' | 'all') =>
  useQuery({ queryKey: ['assigned-comments', scope, status], queryFn: () => api.get<AssignedCommentList>(`/assigned-comments?scope=${scope}&status=${status}`) });
/** Both doors refresh every comment list on screen and the assigned list. */
const refreshComments = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ predicate: (q) => /comments/.test(String(q.queryKey[0])) });
export function useAssignComment() {
  const qc = useQueryClient();
  return useMutation<AssignedComment, ApiError, { commentId: string; assignee_id: string | null; due_on?: string | null; reason: string }>({
    mutationFn: ({ commentId, ...body }) => api.put<AssignedComment>(`/comments/${commentId}/assignment`, { body }),
    onSuccess: () => void refreshComments(qc),
  });
}
export function useAssignmentDone() {
  const qc = useQueryClient();
  return useMutation<AssignedComment, ApiError, { commentId: string; done: boolean; reason: string }>({
    mutationFn: ({ commentId, ...body }) => api.post<AssignedComment>(`/comments/${commentId}/assignment/done`, { body }),
    onSuccess: () => void refreshComments(qc),
  });
}
export function useCommentResolved(queryKey: unknown[]) {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { commentId: string; resolved: boolean }>({
    mutationFn: ({ commentId, resolved }) => (resolved ? api.put<void>(`/comments/${commentId}/resolved`) : api.del<void>(`/comments/${commentId}/resolved`)),
    onSuccess: () => void qc.invalidateQueries({ queryKey }),
  });
}

// ---------------------------------------------------------------------------------------------------------------- X4 to X6 insights
export const useTimeInState = (taskId: string, enabled = true) => useQuery({ queryKey: ['time-in-state', taskId], enabled, queryFn: () => api.get<TaskTimeInState>(`/tasks/${taskId}/time-in-state`) });
export const useBlockedBy = (taskId: string, enabled = true) => useQuery({ queryKey: ['blocked-by', taskId], enabled, queryFn: () => api.get<BlockedBy>(`/tasks/${taskId}/blocked-by`) });
export type InsightFilter = { region_id: string; stage_code: string };
export const useWorkload = (f: InsightFilter) => useQuery({ queryKey: ['workload', f], queryFn: () => api.get<Workload>('/reports/workload', { query: { region_id: f.region_id || undefined, stage_code: f.stage_code || undefined } }) });
/** F1 (0.15.17): median and P85 working days per state, per stage (tasks) or register (records), per region. Completed stays only. */
export const useStateDurations = (entity_type: 'task' | 'register_record', region_id: string) =>
  useQuery({ queryKey: ['state-durations', entity_type, region_id], queryFn: () => api.get<StateDurationsReport>('/reports/state-durations', { query: { entity_type, region_id: region_id || undefined } }) });
export const useTimeReport = (f: InsightFilter & { group_by: 'holder' | 'team'; from: string; to: string }) =>
  useQuery({ queryKey: ['time-report', f], queryFn: () => api.get<TimeInStateReport>('/reports/time-in-state', { query: { group_by: f.group_by, region_id: f.region_id || undefined, stage_code: f.stage_code || undefined, from: f.from || undefined, to: f.to || undefined } }) });

// ---------------------------------------------------------------------------------------------------------------- X7 status updates
export type StatusFilter = { scope: string; region_id: string; team: string };
/** Region health (0.15.241, item 12): the current-week health of every visible region plus the missing-update flag. */
export const useRegionHealth = () => useQuery({ queryKey: ['region-health'], queryFn: () => api.get<RegionHealthBoard>('/status-updates/region-health') });
export const useStatusUpdates = (f: StatusFilter) =>
  useInfiniteQuery({
    queryKey: ['status-updates', f], initialPageParam: '' as string,
    queryFn: ({ pageParam }) => api.get<Page<StatusUpdate>>('/status-updates', { query: { scope: f.scope || undefined, region_id: f.region_id || undefined, team: f.team || undefined, limit: 20, cursor: pageParam } }),
    getNextPageParam: (last) => last.page.next_cursor ?? undefined,
  });
export function useStatusOps() {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: ['status-updates'] });
  return {
    post: useMutation<StatusUpdate, ApiError, StatusUpdateInput>({ mutationFn: (body) => api.post<StatusUpdate>('/status-updates', { body }), onSuccess: settle }),
    edit: useMutation<StatusUpdate, ApiError, { u: StatusUpdate; health?: StatusHealth; summary?: string }>({
      mutationFn: ({ u, health, summary }) => api.patch<StatusUpdate>(`/status-updates/${u.id}`, { version: u.version, body: { ...(health ? { health } : {}), ...(summary !== undefined ? { summary } : {}) } }), onSuccess: settle }),
  };
}

// ---------------------------------------------------------------------------------------------------------------- frozen plans (0.15.480)
export type PlanFreezeList = import('./schema').components['schemas']['PlanFreezeList'];
export type PlanFreezeReport = import('./schema').components['schemas']['PlanFreezeReport'];
export const usePlanFreezes = () => useQuery({ queryKey: ['plan-freezes'], queryFn: () => api.get<PlanFreezeList>('/plan-freezes') });
export const usePlanFreezeReport = (id: string, region: string) =>
  useQuery({ queryKey: ['plan-freeze-report', id, region], enabled: !!id, queryFn: () => api.get<PlanFreezeReport>(`/plan-freezes/${id}/report`, { query: { region_id: region || undefined } }) });
export function useCreatePlanFreeze() {
  const qc = useQueryClient();
  return useMutation<{ id: string; sites: number; rows: number }, ApiError, { label: string; note?: string | null }>({
    mutationFn: (body) => api.post('/plan-freezes', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['plan-freezes'] }),
  });
}
export function useHidePlanFreeze() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/plan-freezes/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['plan-freezes'] }),
  });
}
// ---------------------------------------------------------------------------------------------------------------- time in stage (0.15.482)
export const useSiteStageTimes = (siteId: string) => useQuery({ queryKey: ['stage-times', 'site', siteId], queryFn: () => api.get<import('./types').SiteStageTimes>(`/sites/${siteId}/stage-times`) });
export const useStageTimesReport = (region: string) => useQuery({ queryKey: ['stage-times', 'report', region], queryFn: () => api.get<import('./types').StageTimesReport>('/reports/stage-times', { query: { region_id: region || undefined } }) });

export interface TeamCalendarItem { task_id: string; site_id: string; site_code: string; name_en: string; date: string; late: boolean; holder: { id: string; display_name: string; employee_id: string | null } | null }
/** N-087: open tasks with a planned date and the person each is pinned to, for the caller's own regions (read only). */
export const useTeamCalendar = (enabled: boolean) => useQuery({ queryKey: ['team-calendar'], enabled, queryFn: () => api.get<{ items: TeamCalendarItem[] }>('/reports/team-calendar').then((r) => r.items) });
export const useSiteCompare = (a: string, b: string) => useQuery({ queryKey: ['stage-times', 'compare', a, b], enabled: !!a && !!b && a !== b, queryFn: () => api.get<import('./types').SiteCompare>('/reports/site-compare', { query: { a, b } }) });
