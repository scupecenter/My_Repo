import { hideAlerts } from './optimistic';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError, downloadFile } from './client';
import type {
  Absence, AbsenceInput, Assignment, AssignmentPatch, BulkAssignRequest, BulkResult, Delegation, DelegationInput, ExportPart, ExportPartKey, GroupDetail, Group, MasterExport, MasterExportRequest, MfaExemption,
  Page, PermissionCatalogue, PermissionProfile, PermissionProfileInput, ReassignRequest, ReassignmentAlert, Role, User, UserDetail, UserPickerItem,
} from './types';

const key = (k: string, ...r: unknown[]) => [k, ...r];
const refresh = (qc: QueryClient, ...ks: string[]) => ks.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));

export const useUsers = (f: { q: string; status: string; role_id: string; filter?: string }) =>
  useQuery({ queryKey: key('users', f), queryFn: () => api.get<Page<User>>('/users', { query: { ...f, limit: 200 } }) });
export const useUser = (id: string) => useQuery({ queryKey: key('user', id), queryFn: () => api.get<UserDetail>(`/users/${id}`) });
interface EffectiveAccess { user_id: string; effective: { grants: { module_key: string; action: string; region_ids: 'all' | number[] }[]; nav: string[] }; assignments: Assignment[] }
/** N-040: the final result of role + profile + regions + modules for one person (read-only). */
export const useEffectiveAccess = (id: string) => useQuery({ queryKey: key('effective-access', id), queryFn: () => api.get<EffectiveAccess>(`/users/${id}/effective-access`) });
export interface UnopenableModule { module_key: string; name_en: string; suggested_profile: { id: string; code: string; name_en: string } | null }
/** N-045: modules that no active profile gives View to (read-only warning). */
export const useUnopenableModules = () => useQuery({ queryKey: ['unopenable-modules'], staleTime: 60_000, queryFn: () => api.get<{ items: UnopenableModule[] }>('/permissions/unopenable-modules').then((r) => r.items) });
export const useRoles = () => useQuery({ queryKey: ['roles'], queryFn: () => api.get<{ items: Role[] }>('/roles', { query: { include_inactive: true } }).then((r) => r.items) });
export const useProfiles = (includeInactive = false) =>
  useQuery({ queryKey: ['profiles', includeInactive], staleTime: 60_000, queryFn: () => api.get<{ items: PermissionProfile[] }>('/permission-profiles', { query: { include_inactive: includeInactive } }).then((r) => r.items) });
export const useCatalogue = () => useQuery({ queryKey: ['catalogue'], staleTime: Infinity, queryFn: () => api.get<PermissionCatalogue>('/permissions/catalogue') });
/** The by-role view: `GET /assignments`, ordered by person name, cursor-paged. */
export const useAssignments = (f: { role_id: string; include_ended: boolean; filter?: string }) =>
  useInfiniteQuery({
    queryKey: key('assignments', f), initialPageParam: '',
    queryFn: ({ pageParam }) => api.get<Page<Assignment>>('/assignments', { query: { role_id: f.role_id, include_ended: f.include_ended, filter: f.filter, limit: 100, cursor: pageParam } }),
    getNextPageParam: (last) => last.page.next_cursor ?? undefined,
  });
export const useUnknownAssignmentModules = () =>
  useQuery({ queryKey: ['assignments-unknown-modules'], staleTime: 60_000, queryFn: () => api.get<{ items: { module_key: string; assignments: number; users: number }[]; total: number }>('/assignments/unknown-modules') });
export const useGroups = () => useQuery({ queryKey: ['groups'], queryFn: () => api.get<Page<Group>>('/groups').then((r) => r.items) });
export const useGroup = (id: string | null) => useQuery({ queryKey: key('group', id), enabled: !!id, queryFn: () => api.get<GroupDetail>(`/groups/${id}`) });
export const useMfa = (id: string) => useQuery({ queryKey: key('mfa', id), queryFn: () => api.get<MfaExemption>(`/users/${id}/mfa-exemption`) });
export const useDelegations = (state: string) => useQuery({ queryKey: key('delegations', state), queryFn: () => api.get<Page<Delegation>>('/delegations', { query: { state } }).then((r) => r.items) });
export const useAbsences = () => useQuery({ queryKey: ['absences'], queryFn: () => api.get<Page<Absence>>('/absences').then((r) => r.items) });
export const useAlerts = (cause: string) => useQuery({ queryKey: key('alerts', cause), queryFn: () => api.get<Page<ReassignmentAlert>>('/reassignments/alerts', { query: { cause } }).then((r) => r.items), retry: false });
/** Contract 0.15.54: with a task, the people who may hold that task's level; with a person (and a site), anyone eligible for one of the person's open tasks. */
export const useEligible = (from: string | undefined, q: string, enabled = true, task?: string, site?: string) =>
  useQuery({
    queryKey: key('eligible', from, q, task, site), enabled,
    queryFn: () => api.get<Page<UserPickerItem>>('/reassignments/eligible-users', { query: task ? { task_id: task, q } : { from_user_id: from, site_id: site, q } }).then((r) => r.items),
  });
export const usePicker = (q: string) =>
  useQuery({ queryKey: key('picker', q), enabled: q.trim().length >= 2, queryFn: () => api.get<Page<UserPickerItem>>('/users/picker', { query: { q: q.trim() } }).then((r) => r.items) });

const bulkAssign = (body: BulkAssignRequest) => api.post<BulkResult>('/assignments/bulk-assign', { idempotencyKey: crypto.randomUUID(), body });
export const useBulkAssign = () => {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, BulkAssignRequest>({ mutationFn: bulkAssign, onSettled: () => refresh(qc, 'users', 'user', 'roles', 'assignments') });
};

type Snap = { rollback: () => void };
/** Optimistically patch assignment rows in the cached user detail; rolls back when the server refuses. */
function patchUser(qc: QueryClient, userId: string, fn: (a: Assignment) => Assignment | null) {
  const k = key('user', userId), before = qc.getQueryData<UserDetail>(k);
  if (before) qc.setQueryData<UserDetail>(k, { ...before, assignments: (before.assignments ?? []).flatMap((a) => fn(a) ?? []) });
  return () => qc.setQueryData(k, before);
}
/** A bulk call that answered 200 but refused some rows (precondition_failed, last_admin, self_beneficiary ...). Carries the per-row result. */
export class BulkError extends ApiError {
  constructor(public result: BulkResult) {
    super(409, { type: 'about:blank', title: 'Some rows failed', status: 409, code: result.failed[0].code } as never);
  }
}
const failed = (r: BulkResult) => { if (r.failed.length) throw new BulkError(r); return r; };

export function useEditAssignments(userId: string) {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, { rows: Assignment[]; patch: AssignmentPatch; reason: string }, Snap>({
    mutationFn: ({ rows, patch, reason }) => api.post<BulkResult>('/assignments/bulk-update', { idempotencyKey: crypto.randomUUID(), body: { items: rows.map((r) => ({ id: r.id, version: r.version })), patch, reason } }).then(failed),
    onMutate: async ({ rows, patch }) => {
      await qc.cancelQueries({ queryKey: key('user', userId) });
      const ids = new Set(rows.map((r) => r.id));
      return { rollback: patchUser(qc, userId, (a) => (ids.has(a.id) ? ({ ...a, ...patch } as Assignment) : a)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'user', 'users', 'assignments'),
  });
}
export function useEndAssignments(userId: string) {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, { rows: Assignment[]; reason: string }, Snap>({
    mutationFn: ({ rows, reason }) => api.post<BulkResult>('/assignments/bulk-end', { idempotencyKey: crypto.randomUUID(), body: { items: rows.map((r) => ({ id: r.id, version: r.version })), reason } }).then(failed),
    onMutate: async ({ rows }) => {
      await qc.cancelQueries({ queryKey: key('user', userId) });
      const ids = new Set(rows.map((r) => r.id));
      return { rollback: patchUser(qc, userId, (a) => (ids.has(a.id) ? { ...a, is_active_now: false, valid_to: new Date().toISOString() } : a)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'user', 'users', 'roles', 'assignments'),
  });
}

/** End rows from the by-role view. The rows leave the cached list at once and come back if the server refuses. */
export function useEndByRole() {
  const qc = useQueryClient();
  type Cache = { pages: Page<Assignment>[]; pageParams: unknown[] };
  return useMutation<BulkResult, ApiError, { rows: Assignment[]; reason: string; dry_run?: boolean }, Snap>({
    mutationFn: ({ rows, reason, dry_run }) => api.post<BulkResult>('/assignments/bulk-end', { idempotencyKey: crypto.randomUUID(), body: { items: rows.map((r) => ({ id: r.id, version: r.version })), reason, dry_run: !!dry_run } }),
    onMutate: async ({ rows, dry_run }) => {
      if (dry_run) return { rollback: () => {} };
      await qc.cancelQueries({ queryKey: ['assignments'] });
      const snaps = qc.getQueriesData<Cache>({ queryKey: ['assignments'] });
      const ids = new Set(rows.map((r) => r.id));
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.filter((a) => !ids.has(a.id)) })) }));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: (_d, _e, v) => { if (!v.dry_run) refresh(qc, 'assignments', 'user', 'users', 'roles'); },
  });
}
export const useCopyAssignments = () => {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, { from_user_id: string; to_user_ids: string[]; mode: 'add' | 'replace'; reason: string; dry_run: boolean }>({
    mutationFn: (body) => api.post<BulkResult>('/assignments/copy', { idempotencyKey: crypto.randomUUID(), body }),
    onSettled: () => refresh(qc, 'users', 'user'),
  });
};
export const useSetMfa = (userId: string) => {
  const qc = useQueryClient();
  return useMutation<MfaExemption, ApiError, { reason: string; until?: string | null; revoke?: boolean }>({
    mutationFn: ({ revoke, ...b }) => (revoke ? api.post(`/users/${userId}/mfa-exemption/revoke`, { body: { reason: b.reason } }) : api.put(`/users/${userId}/mfa-exemption`, { body: b })),
    onSettled: () => refresh(qc, 'mfa', 'users', 'user'),
  });
};

export const useCreateProfile = () => {
  const qc = useQueryClient();
  return useMutation<PermissionProfile, ApiError, PermissionProfileInput>({ mutationFn: (body) => api.post('/permission-profiles', { body }), onSettled: () => refresh(qc, 'profiles') });
};
/** `PUT` replaces the whole profile; `If-Match` carries its version. Optimistic in the cached lists, rolled back on failure. */
export function useReplaceProfile() {
  const qc = useQueryClient();
  return useMutation<PermissionProfile, ApiError, { profile: PermissionProfile; body: PermissionProfileInput }, Snap>({
    mutationFn: ({ profile, body }) => api.put(`/permission-profiles/${profile.id}`, { version: profile.version, body }),
    onMutate: async ({ profile, body }) => {
      await qc.cancelQueries({ queryKey: ['profiles'] });
      const snaps = qc.getQueriesData<PermissionProfile[]>({ queryKey: ['profiles'] });
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, d.map((p) => (p.id === profile.id ? { ...p, name_en: body.name_en, name_ar: body.name_ar ?? null, description: body.description ?? null, is_active: body.is_active ?? true, grants: body.grants } : p))));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'profiles', 'assignments'),
  });
}

export const useCreateRole = () => {
  const qc = useQueryClient();
  return useMutation<Role, ApiError, Record<string, unknown>>({ mutationFn: (body) => api.post('/roles', { body }), onSettled: () => refresh(qc, 'roles', 'user', 'users', 'assignments') });
};
export function useRolePatch() {
  const qc = useQueryClient();
  return useMutation<Role, ApiError, { role: Role; patch: Partial<Role>; reason: string }, Snap>({
    mutationFn: ({ role, patch, reason }) => api.patch(`/roles/${role.id}`, { version: role.version, body: { ...patch, reason } }),
    onMutate: async ({ role, patch }) => {
      await qc.cancelQueries({ queryKey: ['roles'] });
      const before = qc.getQueryData<Role[]>(['roles']);
      qc.setQueryData<Role[]>(['roles'], (b) => b?.map((r) => (r.id === role.id ? { ...r, ...patch } : r)));
      return { rollback: () => qc.setQueryData(['roles'], before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'roles', 'user', 'users', 'assignments'), // a role's name and default profile show on user pages and assignment lists
  });
}

export const useCreateGroup = () => {
  const qc = useQueryClient();
  return useMutation<GroupDetail, ApiError, { name: string; reason: string }>({ mutationFn: (body) => api.post('/groups', { body }), onSettled: () => refresh(qc, 'groups') });
};
/** Item 251: PATCH /groups/{id} rename/describe/deactivate; If-Match carries the content version, step-up is answered by the client handler. */
export const useUpdateGroup = (groupId: string) => {
  const qc = useQueryClient();
  return useMutation<GroupDetail, ApiError, { version: number; name: string; description: string | null; is_active: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.patch(`/groups/${groupId}`, { version, body }),
    onSettled: () => refresh(qc, 'group', 'groups'),
  });
};
export const useAddMembers = (groupId: string) => {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, { user_ids: string[]; reason: string }>({ mutationFn: (body) => api.post(`/groups/${groupId}/members`, { body }), onSettled: () => refresh(qc, 'group', 'groups') });
};
export const useSetMemberEnd = (groupId: string) => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { userId: string; ends_on: string | null; reason: string }>({
    mutationFn: ({ userId, ...body }) => api.patch(`/groups/${groupId}/members/${userId}`, { body }),
    onSettled: () => refresh(qc, 'group'),
  });
};
export function useRemoveMember(groupId: string) {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { userId: string; reason: string }, Snap>({
    mutationFn: ({ userId, reason }) => api.del(`/groups/${groupId}/members/${userId}`, { query: { reason } }),
    onMutate: async ({ userId }) => {
      await qc.cancelQueries({ queryKey: key('group', groupId) });
      const k = key('group', groupId), before = qc.getQueryData<GroupDetail>(k);
      if (before) qc.setQueryData<GroupDetail>(k, { ...before, members: before.members?.filter((m) => m.user.id !== userId) });
      return { rollback: () => qc.setQueryData(k, before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'group', 'groups'),
  });
}

export const useCreateDelegation = () => {
  const qc = useQueryClient();
  return useMutation<Delegation, ApiError, DelegationInput>({ mutationFn: (body) => api.post('/delegations', { body }), onSettled: () => refresh(qc, 'delegations') });
};
export function useRevokeDelegation() {
  const qc = useQueryClient();
  return useMutation<Delegation, ApiError, { id: string; reason: string }, Snap>({
    mutationFn: ({ id, reason }) => api.post(`/delegations/${id}/revoke`, { body: { reason } }),
    onMutate: async ({ id }) => {
      await qc.cancelQueries({ queryKey: ['delegations'] });
      const snaps = qc.getQueriesData<Delegation[]>({ queryKey: ['delegations'] });
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, d.map((x) => (x.id === id ? { ...x, state: 'revoked' as const } : x))));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'delegations'),
  });
}

export const useCreateAbsence = () => {
  const qc = useQueryClient();
  return useMutation<Absence, ApiError, AbsenceInput>({ mutationFn: (body) => api.post('/absences', { body }), onSettled: () => refresh(qc, 'absences', 'alerts') });
};
export function useDeleteAbsence() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, Absence, Snap>({
    mutationFn: (a) => api.del(`/absences/${a.id}`, { version: a.version }),
    onMutate: async (a) => {
      await qc.cancelQueries({ queryKey: ['absences'] });
      const before = qc.getQueryData<Absence[]>(['absences']);
      qc.setQueryData<Absence[]>(['absences'], before?.filter((x) => x.id !== a.id));
      return { rollback: () => qc.setQueryData(['absences'], before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'absences', 'alerts'),
  });
}
/** Lead decision: the alerts that the call covers vanish at once; rolled back when it fails (for example not_eligible_holder). */
export function useReassign() {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, { req: ReassignRequest; hide: (a: ReassignmentAlert) => boolean }, Snap>({
    mutationFn: ({ req }) => api.post('/tasks/reassign', { idempotencyKey: crypto.randomUUID(), body: req }),
    onMutate: async ({ hide, req }) => {
      if (req.dry_run) return { rollback: () => {} };
      return hideAlerts<ReassignmentAlert>(qc, hide);
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'alerts', 'my-work', 'approvals', 'site-tasks', 'task'),
  });
}

export const useExportParts = (enabled: boolean) => useQuery({ queryKey: ['export-parts'], enabled, queryFn: () => api.get<{ items: ExportPart[] }>('/exports/parts').then((r) => r.items) });
export const useExports = (enabled: boolean) =>
  useQuery({
    queryKey: ['exports'], enabled, queryFn: () => api.get<Page<MasterExport>>('/exports/master').then((r) => r.items),
    refetchInterval: (q) => (q.state.data?.some((e) => e.status === 'queued' || e.status === 'running') ? 1000 : false),
  });
export const useStartExport = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, MasterExportRequest>({ mutationFn: (body) => api.post('/exports/master', { idempotencyKey: crypto.randomUUID(), body }), onSettled: () => refresh(qc, 'exports') });
};
export const downloadExport = (id: string) => downloadFile(`/exports/master/${id}/download`);

/** Column codes a list screen may send in `ExportView.columns` for one part. */
export const useExportColumns = (source: ExportPartKey) =>
  useQuery({
    queryKey: ['export-columns'], staleTime: Infinity,
    queryFn: () => api.get<{ items: ExportPart[] }>('/exports/parts', { query: { include_columns: true } }).then((r) => r.items),
    select: (items) => items.find((p) => p.key === source)?.columns?.map((c) => c.code),
  }).data;

export interface AccessRequest { id: string; user_id: string; user_name: string; area: string; module_key: string | null; note: string | null; status: 'open' | 'granted' | 'declined'; created_at: string; decided_at: string | null; decision_reason: string | null; profile_id: string | null }
/** N-045 option B: the open access requests (System Admin or someone who may edit profiles). */
export const useAccessRequests = (enabled: boolean) => useQuery({ queryKey: ['access-requests'], enabled, queryFn: () => api.get<{ items: AccessRequest[] }>('/access-requests', { query: { status: 'open' } }).then((r) => r.items) });
/** Records the decision only; the grant itself goes through `useReplaceProfile` (the existing profile path). */
export function useDecideAccessRequest() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string; status: 'granted' | 'declined'; profile_id?: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/access-requests/${id}/decision`, { body }),
    onSettled: () => refresh(qc, 'access-requests'),
  });
}

interface RoleResponsibility { module_key: string; module_name_en: string; actions: string[]; screens: { key: string; name_en: string }[]; owner_role: { id: string; code: string; name_en: string } }
interface RoleResponsibilities { role: Role; default_profile: { id: string; code: string; name_en: string } | null; responsibilities: RoleResponsibility[]; rights: string[]; capabilities: string[]; dashboard_tabs: string[] }
/** K-4 (DAY1-18): the responsibilities of one role — its default profile's grants, each with its module and screens. */
export const useRoleResponsibilities = (id: string | null) => useQuery({ queryKey: key('role-responsibilities', id), enabled: !!id, queryFn: () => api.get<RoleResponsibilities>(`/roles/${id}/responsibilities`) });
/** K-4 (N-045, migration 10600): one call grants View on the request's module to a profile and marks the request granted. Needs the one-click-grant switch on. */
export function useGrantAccessRequest() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string; profile_id: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/access-requests/${id}/grant`, { body }),
    onSettled: () => refresh(qc, 'access-requests', 'unopenable-modules', 'profiles', 'assignments'),
  });
}

export interface AccessRequestTexts { title: string; body: string; granted: string; declined: string; version: number }
/** Settings texts of the access-request notices (System Admin only). Empty means the built-in default. */
export const useAccessRequestTexts = (enabled: boolean) => useQuery({ queryKey: ['access-request-texts'], enabled, queryFn: () => api.get<AccessRequestTexts>('/access-requests/texts') });
export function useSaveAccessRequestTexts() {
  const qc = useQueryClient();
  return useMutation<AccessRequestTexts, ApiError, { version: number; body: Omit<AccessRequestTexts, 'version'> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/access-requests/texts', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['access-request-texts'] }),
  });
}

interface OneClickGrant { enabled: boolean; notify_requester: boolean; version: number }
/** K-4 (N-045, migration 10600): the one-click grant switch, off by default (System Admin only). */
export const useOneClickGrant = (enabled: boolean) => useQuery({ queryKey: ['one-click-grant'], enabled, queryFn: () => api.get<OneClickGrant>('/settings/one-click-grant') });
export function useSaveOneClickGrant() {
  const qc = useQueryClient();
  return useMutation<OneClickGrant, ApiError, { version: number; body: Omit<OneClickGrant, 'version'> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/one-click-grant', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['one-click-grant'] }),
  });
}

interface RoleImpact { role: { id: string; code: string; name_en: string; is_active: boolean }; active_assignments: number; open_assignments: number; all_assignments: number; users: number; can_delete: boolean; can_disable: boolean }
/** 12311: impact preview before deleting or disabling a position / permission profile. */
export const useRoleImpact = (id: string | null) => useQuery({ queryKey: key('role-impact', id), enabled: !!id, queryFn: () => api.get<RoleImpact>(`/roles/${id}/impact`) });
/** 12311: safe delete — the server refuses while the position/profile is still referenced. */
export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string; reason: string }>({ mutationFn: ({ id, reason }) => api.del(`/roles/${id}`, { body: { reason } }), onSettled: () => refresh(qc, 'roles', 'users', 'assignments') });
}
interface ProfileImpact { profile: { id: string; code: string; name_en: string; is_active: boolean }; grants: number; roles_default: number; active_assignments: number; users: number; field_rules: number; can_delete: boolean }
export const useProfileImpact = (id: string | null) => useQuery({ queryKey: key('profile-impact', id), enabled: !!id, queryFn: () => api.get<ProfileImpact>(`/permission-profiles/${id}/impact`) });
export function useDeleteProfile() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string; reason: string }>({ mutationFn: ({ id, reason }) => api.del(`/permission-profiles/${id}`, { body: { reason } }), onSettled: () => refresh(qc, 'profiles', 'roles', 'users', 'assignments') });
}

export interface CommitteePolicyLink { steering_committee_route: string; key: string; policy_en: string; policy_ar: string; carrier_en: string; carrier_ar: string; evidence: string; carrier_status: 'on_main' | 'open_pr' | 'excluded'; carrier_ref: string; owner_path: string; review_status: 'current' | 'needs_review' | 'superseded'; status_note: string | null; updated_at: string | null }
interface SteeringDecisionRef { decision_ref: string; outcome: string; status: string; effect_status: string; binding: boolean; submission_id: string; project_id: string | null; project_display_code: string | null; evidence_pack_sha256: string; quorum_votes_recorded: number; quorum_pct: number | null; quorum_min: number | null; actions_total: number; actions_closed: number; actions_open: number; closure_evidence_count: number; decided_at: string; route: string }
export interface CommitteePolicyReport { steering_decision_count: number; steering_decisions: SteeringDecisionRef[]; version: number; generated_at: string; enabled: boolean; show_on_mobile: boolean; show_steering_link: boolean; steering_committee: { route: string | null; decision_place: string; referral_only: boolean; decision_ref_source: string }; review_cadence_days: number; summary: { total: number; on_main: number; open_pr: number; excluded: number; current: number; needs_review: number; superseded: number }; items: CommitteePolicyLink[] }
/** m209: the committee policy link report — the #3321 mapping as data, each row with its carrier and its owning records path. */
export const useCommitteePolicyReport = (enabled: boolean) => useQuery({ queryKey: ['committee-policy-report'], enabled, queryFn: () => api.get<CommitteePolicyReport>('/reports/committee-policy') });
/** Moves one policy through the review workflow (reason, step-up, audited; a change notifies the System Admins). */
export function useSetCommitteePolicyLink() {
  const qc = useQueryClient();
  return useMutation<CommitteePolicyReport, ApiError, { key: string; review_status: 'current' | 'needs_review' | 'superseded'; note: string; version: number; reason: string }>({
    mutationFn: ({ key, ...body }) => api.patch(`/reports/committee-policy/${key}`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['committee-policy-report'] }),
  });
}

export interface CommitteePolicySettings { enabled: boolean; review_cadence_days: number; notify_on_change: boolean; show_on_mobile: boolean; show_steering_link: boolean; version: number }
/** m209: the report settings (review cadence, change notice, mobile). System Admin only. */
export const useCommitteePolicySettings = (enabled: boolean) => useQuery({ queryKey: ['committee-policy-settings'], enabled, queryFn: () => api.get<CommitteePolicySettings>('/settings/committee-policy-links') });
export function useSaveCommitteePolicySettings() {
  const qc = useQueryClient();
  return useMutation<CommitteePolicySettings, ApiError, { version: number; body: Omit<CommitteePolicySettings, 'version'> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/committee-policy-links', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['committee-policy-settings'] }),
  });
}

interface ProjectRegisterLink { id: string; project_id: string; project_display_code: string; record_entity_id: string; register_key: string; record_id: string; note: string | null; created_at: string; record_state: string | null; record_is_current: boolean | null; register_name_en: string; register_name_ar: string }
interface ProjectRegisterLinks { project_id: string; project_display_code: string | null; enabled: boolean; show_on_mobile: boolean; total: number; links: ProjectRegisterLink[] }
/** m205: the links of one project — register records bound to the project by project identity. */
export const useProjectRegisterLinks = (projectId: string, enabled: boolean) => useQuery({ queryKey: ['project-register-links', projectId], enabled: !!projectId && enabled, queryFn: () => api.get<ProjectRegisterLinks>(`/projects/${encodeURIComponent(projectId)}/register-links`) });
/** Links one current register record to the project (reason, step-up, audited; adding notifies the System Admins). */
export function useAddProjectRegisterLink() {
  const qc = useQueryClient();
  return useMutation<ProjectRegisterLinks, ApiError, { project_id: string; register_key: string; record_id: string; note?: string; reason: string }>({
    mutationFn: ({ project_id, ...body }) => api.post(`/projects/${encodeURIComponent(project_id)}/register-links`, { body }),
    onSettled: (_d, _e, v) => void qc.invalidateQueries({ queryKey: ['project-register-links', v.project_id] }),
  });
}
/** Unlinks one record from the project (reason, step-up, audited). */
export function useRemoveProjectRegisterLink() {
  const qc = useQueryClient();
  return useMutation<ProjectRegisterLinks, ApiError, { project_id: string; id: string; reason: string }>({
    mutationFn: ({ project_id, id, reason }) => api.del(`/projects/${encodeURIComponent(project_id)}/register-links/${id}`, { body: { reason } }),
    onSettled: (_d, _e, v) => void qc.invalidateQueries({ queryKey: ['project-register-links', v.project_id] }),
  });
}
/** m205 reverse view: the projects one register record is linked to (shown on the record page). */
export const useRecordProjects = (registerKey: string, recordId: string, enabled: boolean) => useQuery({ queryKey: ['record-projects', registerKey, recordId], enabled: !!registerKey && !!recordId && enabled, queryFn: () => api.get<{ register_key: string; record_id: string; projects: { project_id: string; project_display_code: string }[] }>(`/registers/${encodeURIComponent(registerKey)}/records/${encodeURIComponent(recordId)}/projects`) });

export interface ProjectRegisterLinkSettings { enabled: boolean; show_on_mobile: boolean; notify_on_link: boolean; version: number }
/** m205: the layer settings (mobile, link notice). System Admin only. */
export const useProjectRegisterLinkSettings = (enabled: boolean) => useQuery({ queryKey: ['project-register-link-settings'], enabled, queryFn: () => api.get<ProjectRegisterLinkSettings>('/settings/project-register-links') });
export function useSaveProjectRegisterLinkSettings() {
  const qc = useQueryClient();
  return useMutation<ProjectRegisterLinkSettings, ApiError, { version: number; body: Omit<ProjectRegisterLinkSettings, 'version'> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/project-register-links', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['project-register-link-settings'] }),
  });
}

export interface M365GapItem { key: string; area: 'sso' | 'scim' | 'integration' | 'report'; title_en: string; title_ar: string; detail_en: string; detail_ar: string; severity: 'low' | 'medium' | 'high' | 'critical'; detection: 'setting' | 'manual'; detected: boolean; setting_field: string | null; carrier_ref: string | null; status: 'open' | 'investigating' | 'resolved'; status_note: string | null; updated_by: string | null; updated_at: string | null }
export interface M365GapSso { enabled: boolean; tenant_set: boolean; oidc_enabled: boolean; saml_enabled: boolean; scim_enabled: boolean; jit_provision: boolean; allowed_domains: string[] }
export interface M365GapReport { version: number; generated_at: string; sso: M365GapSso; summary: { total: number; detected: number; open: number; investigating: number; resolved: number }; items: M365GapItem[] }
/** REP2-F1: the M365 gap report. The list is computed live, so the page never shows a stale gap. */
export const useM365GapReport = (enabled: boolean) => useQuery({ queryKey: ['m365-gap-report'], enabled, queryFn: () => api.get<M365GapReport>('/reports/m365-gap') });
/** Moves one gap through the status workflow (reason, step-up, audited in the database). */
export function useSetM365GapItem() {
  const qc = useQueryClient();
  return useMutation<M365GapReport, ApiError, { key: string; status: 'open' | 'investigating' | 'resolved'; note: string; version: number; reason: string }>({
    mutationFn: ({ key, ...body }) => api.patch(`/reports/m365-gap/${key}`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['m365-gap-report'] }),
  });
}

export interface M365GapReportSettings { enabled: boolean; review_cadence_days: number; notify_on_new_gap: boolean; version: number }
/** REP2-F1: the report settings (review cadence, reopen notice). System Admin only. */
export const useM365GapReportSettings = (enabled: boolean) => useQuery({ queryKey: ['m365-gap-report-settings'], enabled, queryFn: () => api.get<M365GapReportSettings>('/settings/m365-gap-report') });
export function useSaveM365GapReportSettings() {
  const qc = useQueryClient();
  return useMutation<M365GapReportSettings, ApiError, { version: number; body: Omit<M365GapReportSettings, 'version'> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/m365-gap-report', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['m365-gap-report-settings'] }),
  });
}
