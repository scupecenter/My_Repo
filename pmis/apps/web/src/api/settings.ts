import { hideAlerts } from './optimistic';
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError, downloadFile, type RequestOptions } from './client';
import type { NotificationsModule, NotificationIntelligenceState, LoginPageInput, CapacityPlan, CapacityPlanSettings, OpsLimits, TrainingMode, PasskeyItem, PasskeySetting, MyPasskeys, AlertRuleInput, AlertRuleSaved, AlertRulesResponse, AutomationFlowSaved, IssueStoppedRowList, IssueTaskMapItem, IssueTaskMapList, ActiveSession, ActOnBehalfRequest, DownloadLocks, UiAsset, Calendar, CalendarConfirmation, MailNotificationKinds, ImportsSettings, ContractorPerformanceReport, ContractorPerformanceThresholds, DashboardFinanceReaders, ContractorPerformanceSettings, NavLayoutSetting, UiIdentity, UiBrand, LoginPage, SecurityLocks, SupportAccessSetting, GuestAccessSetting, Guest, Delegation, NavLayoutT, ContractorRules, ContractorRulesInput, GecolHlcCounts, ContractorsCompletenessReport, TeamScopeMismatchReport, DeletedUser, PurgedUser, DlpSettings, DlpVersion, DlpVersionInput, Holiday, HolidayChangeResult, HolidayInput, HolidayPatch, HolidaySummary, IdleTaskAlertSetting, Job, LogIntegrity, LogLegalHold, LogLegalHoldInput, LogRetention, LogRetentionInput, NewDeviceCodeSetting, DashboardTargetPolicy, AlertRuleRun, ApiToken, ApiTokenSetting, WarehouseLots, CalendarEngine, PmoAllocationSimulationList, PmoAllocationConflicts, PmoAllocationList, PmoAllocationSettings, PmoWorkforceState, PmoReprioritizationState,
  NotificationPolicy, NotificationPolicyInput, NotificationTypeDef, Page, ReassignmentAlert, SecurityLogEntry, SessionRevokeResult, SlaPublishPreview, SlaRuleSet, SlaRuleSetPublishResult, SlaRuleSetSummary, SlaTaskRule, StaffCard, StaffVisibility, StructuralFreeze,
  TaskDefinition, TeamScopeMatch, TeamScopeMatchInput, TransitionResultT, User, UserDetail, WeekendDaysResult, WeightSet, WeightSetCode, WeightSetInput, WeightSetPreview, WeightSetPublishResult, WorkflowVersion, WorkflowVersionSummary,
  AccessExplanation, AccessReview, ViewLogSettings, ViewLog,
  EmailInSettings, EmailInDrafts,
} from './types';

import type { DuplicateRowsSettings, SecurityPagesAccess, SecurityRoleAccess, SigninBlock, SsoPublic, SsoSettings, SsoSettingsInput, SsoTestResult } from './types';
// The public signed-out reads live in ./publicSettings (entry-chunk weight, SKILLS-FIX-20261218-18); re-exported so signed-in imports are unchanged.
export { useLoginPagePublic, useUiProductName, type UiProductName } from './publicSettings';
import type { UiProductName } from './publicSettings';

const refresh = (qc: QueryClient, ...ks: string[]) => ks.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
type Snap = { rollback: () => void };

// ---------------------------------------------------------------- calendar
export const useHolidays = (year: number | null) =>
  useQuery({ queryKey: ['holidays', year], queryFn: () => api.get<{ items: Holiday[]; summary: HolidaySummary }>('/settings/holidays', { query: { year } }) });
export const useCalendar = () => useQuery({ queryKey: ['calendars'], queryFn: () => api.get<{ items: Calendar[] }>('/settings/calendars').then((r) => r.items[0]) });

export const useCreateHoliday = () => {
  const qc = useQueryClient();
  return useMutation<HolidayChangeResult, ApiError, HolidayInput>({ mutationFn: (body) => api.post('/settings/holidays', { body }), onSettled: () => refresh(qc, 'holidays', 'calendars') });
};
/** Edit or confirm a holiday; the row changes in the list at once and goes back if the server refuses. */
export function useHolidayChange() {
  const qc = useQueryClient();
  return useMutation<HolidayChangeResult, ApiError, { h: Holiday; patch: HolidayPatch | { reason: string; date?: string; confirm: true } }, Snap>({
    mutationFn: ({ h, patch }) => ('confirm' in patch
      ? api.post(`/settings/holidays/${h.id}/confirm`, { version: h.version, body: { reason: patch.reason, ...(patch.date ? { date: patch.date } : {}) } })
      : api.patch(`/settings/holidays/${h.id}`, { version: h.version, body: patch })),
    onMutate: async ({ h, patch }) => {
      await qc.cancelQueries({ queryKey: ['holidays'] });
      const snaps = qc.getQueriesData<{ items: Holiday[] }>({ queryKey: ['holidays'] });
      const { reason: _r, confirm, ...rest } = patch as Record<string, unknown>; void _r;
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, { ...d, items: d.items.map((x) => (x.id === h.id ? { ...x, ...rest, ...(confirm ? { tentative: false } : {}) } : x)) }));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'holidays', 'calendars'),
  });
}
export function useDeleteHoliday() {
  const qc = useQueryClient();
  return useMutation<HolidayChangeResult, ApiError, { h: Holiday; reason: string }, Snap>({
    mutationFn: ({ h, reason }) => api.del(`/settings/holidays/${h.id}`, { version: h.version, query: { reason } }),
    onMutate: async ({ h }) => {
      await qc.cancelQueries({ queryKey: ['holidays'] });
      const snaps = qc.getQueriesData<{ items: Holiday[] }>({ queryKey: ['holidays'] });
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, { ...d, items: d.items.filter((x) => x.id !== h.id) }));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'holidays', 'calendars'),
  });
}
export const useImportHolidays = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { file: File; reason: string }>({
    mutationFn: ({ file, reason }) => { const fd = new FormData(); fd.append('file', file); fd.append('reason', reason); return api.post('/settings/holidays/import', { idempotencyKey: crypto.randomUUID(), body: fd }); },
    onSettled: () => refresh(qc, 'holidays', 'calendars'),
  });
};
export const useSetWeekend = () => {
  const qc = useQueryClient();
  return useMutation<WeekendDaysResult, ApiError, { weekend_days: number[]; reason: string }>({ mutationFn: (body) => api.put('/settings/weekend-days', { body }), onSettled: () => refresh(qc, 'calendars') });
};

/** 0.14.2 (Q440): confirm or withdraw the official calendar. The ETag of the read is the If-Match of the write. */
export const useCalendarConfirmation = () => useQuery({ queryKey: ['calendar-confirmation'], queryFn: () => api.get<CalendarConfirmation>('/settings/calendar-confirmation') });
export const useSetCalendarConfirmation = () => {
  const qc = useQueryClient();
  return useMutation<CalendarConfirmation, ApiError, { version: number; confirmed: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/calendar-confirmation', { version, body }),
    onSettled: () => refresh(qc, 'calendar-confirmation', 'holidays', 'calendars'),
  });
};

/** 0.14.2 (Q441): the notification kinds that are also mailed (System Admin only; step-up on save). */
export const useMailKinds = () => useQuery({ queryKey: ['mail-kinds'], retry: false, queryFn: () => api.get<MailNotificationKinds>('/settings/mail-notification-kinds') });
export const useSetMailKinds = () => {
  const qc = useQueryClient();
  return useMutation<MailNotificationKinds, ApiError, { version: number; kinds: string[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/mail-notification-kinds', { version, body }), onSettled: () => refresh(qc, 'mail-kinds'),
  });
};

/** 0.15.261 (migration 0364): the mail policy (global switch, internal or external recipients, per kind). System Admin only; step-up on save. */
type MailPolicyDoc = import('./schema').components['schemas']['MailPolicy'];
type MailPolicySave = import('./schema').components['schemas']['MailPolicyInput'] & { reason: string };
export const useMailPolicy = () => useQuery({ queryKey: ['mail-policy'], retry: false, queryFn: () => api.get<MailPolicyDoc>('/settings/mail-policy') });
export const useSetMailPolicy = () => {
  const qc = useQueryClient();
  return useMutation<MailPolicyDoc, ApiError, { version: number } & MailPolicySave>({
    mutationFn: ({ version, ...body }) => api.put('/settings/mail-policy', { version, body }), onSettled: () => refresh(qc, 'mail-policy'),
  });
};

/** 0.14.6: the background threshold of batches (imports.async_rows). Read by everyone; changed by a System Admin or an all-regions delegate of settings, with a reason. */
/** 0.15.41 (migration 0130): Settings, Identity & themes. Saving refreshes /me so the design of the page follows at once. */
export const useUiIdentity = () => useQuery({ queryKey: ['ui-identity'], queryFn: () => api.get<UiIdentity>('/settings/identity') });
export const useSetUiIdentity = () => {
  const qc = useQueryClient();
  return useMutation<UiIdentity, ApiError, { version: number; default_brand: UiBrand; allow_user_choice: boolean; defaults?: UiIdentity['defaults']; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/identity', { version, body }), onSettled: () => refresh(qc, 'ui-identity', 'me', 'my-profile'),
  });
};
/** 0.15.595 (migration 0666): resource capacity planning. The settings (skills, crews, efforts) and the weekly plan computed from the open tasks. */
export const useCapacitySettings = () => useQuery({ queryKey: ['capacity-settings'], queryFn: () => api.get<CapacityPlanSettings>('/settings/capacity-plan') });
export const useCapacityPlan = (regionId: string) => useQuery({ queryKey: ['capacity-plan', regionId], queryFn: () => api.get<CapacityPlan>('/capacity/plan', { query: { region_id: regionId || undefined } }) });
export const useSetCapacitySettings = () => {
  const qc = useQueryClient();
  return useMutation<CapacityPlanSettings, ApiError, { version: number; skills: CapacityPlanSettings['skills']; crews: CapacityPlanSettings['crews']; efforts: CapacityPlanSettings['efforts']; days_per_week: number; utilization_pct: number; horizon_weeks: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/capacity-plan', { version, body }), onSettled: () => refresh(qc, 'capacity-settings', 'capacity-plan'),
  });
};
/** 0.15.9669 (migration 9669): PMO allocation. Dated allocations by hours or percentages, request-and-commit, conflicts and simulation. */
export const usePmoAllocationSettings = () => useQuery({ queryKey: ['pmo-allocation-settings'], queryFn: () => api.get<PmoAllocationSettings>('/settings/pmo-allocation') });
export const useSetPmoAllocationSettings = () => {
  const qc = useQueryClient();
  return useMutation<PmoAllocationSettings, ApiError, { version: number; default_mode: PmoAllocationSettings['default_mode']; default_weekly_hours: number; over_allocation_pct: number; request_ttl_days: number; simulation_weeks: number; notify_decisions: boolean; reallocation_enabled: boolean; reallocation_go_live_weight: number; reallocation_capacity_weight: number; reallocation_min_score: number; reallocation_horizon_weeks: number; qualification_mode?: PmoAllocationSettings['qualification_mode']; critical_skill_codes?: string[]; critical_skill_requirements?: PmoAllocationSettings['critical_skill_requirements']; qualification_warn_days?: number; qualification_waiver_enabled?: boolean; qualification_waiver_max_days?: number; qualification_notify_enabled?: boolean; qualification_warn_only?: boolean; qualification_min_levels?: Record<string, string>; qualification_proof_required_skills?: string[]; qualification_certificate_codes?: Record<string, string>; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/pmo-allocation', { version, body }), onSettled: () => refresh(qc, 'pmo-allocation-settings'),
  });
};
export const usePmoAllocations = (regionId: string, status: string) => useQuery({ queryKey: ['pmo-allocations', regionId, status], queryFn: () => api.get<PmoAllocationList>('/pmo/allocations', { query: { region_id: regionId || undefined, status: status || undefined } }) });
export const usePmoAllocConflicts = (regionId: string) => useQuery({ queryKey: ['pmo-alloc-conflicts', regionId], queryFn: () => api.get<PmoAllocationConflicts>('/pmo/allocations/conflicts', { query: { region_id: regionId || undefined } }) });
export const usePmoWorkforce = () => useQuery({ queryKey: ['pmo-workforce'], queryFn: () => api.get<PmoWorkforceState>('/pmo/workforce') });
export const useSetPmoWorkforceSettings = () => {
  const qc = useQueryClient();
  return useMutation<PmoWorkforceState, ApiError, { version: number; enabled: boolean; horizon_periods: number; target_utilisation_pct: number; overload_pct: number; contractor_share_cap_pct: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/pmo-workforce', { version, body }), onSettled: () => refresh(qc, 'pmo-workforce'),
  });
};
export const usePmoReprioritization = () => useQuery({ queryKey: ['pmo-reprioritization'], queryFn: () => api.get<PmoReprioritizationState>('/pmo/allocations/reprioritization') });
export const useSetPmoReprioritizationSettings = () => {
  const qc = useQueryClient();
  return useMutation<PmoReprioritizationState, ApiError, { version: number; enabled: boolean; funding_weight: number; risk_weight: number; strategy_weight: number; min_change_score: number; max_rank_move: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/pmo-reprioritization', { version, body }), onSettled: () => refresh(qc, 'pmo-reprioritization'),
  });
};
export const usePmoAllocSimulations = () => useQuery({ queryKey: ['pmo-alloc-simulations'], queryFn: () => api.get<PmoAllocationSimulationList>('/pmo/allocation-simulations') });
/** 0.15.97 (migration 0197): Settings, Screens, Login page. The public read answers only what the signed-out pages render. */
export const useLoginPage = () => useQuery({ queryKey: ['login-page'], queryFn: () => api.get<LoginPage>('/settings/login-page') });
/** 0.15.1631 (migration 0904, N-108 block part): the sign-in block. System Admin only; the public read is what the sign-in page shows. */
export const useSigninBlock = () => useQuery({ queryKey: ['signin-block'], queryFn: () => api.get<SigninBlock>('/settings/signin-block'), staleTime: 60_000 });
export const useSetSigninBlock = () => {
  const qc = useQueryClient();
  return useMutation<SigninBlock, ApiError, { version: number; enabled: boolean; text_en: string; text_ar: string; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/signin-block', { version, body }), onSettled: () => refresh(qc, 'signin-block', 'signin-block-public'),
  });
};
/** SSO (migration 9632): Settings > Security > SSO (Microsoft 365 / Entra ID), off by default; secrets write-only. */
export const useSsoSettings = () => useQuery({ queryKey: ['sso-settings'], queryFn: () => api.get<SsoSettings>('/settings/sso') });
export const useSsoPublic = () => useQuery({ queryKey: ['sso-public'], queryFn: () => api.get<SsoPublic>('/settings/sso/public'), staleTime: 30_000, retry: 1 });
export const useSetSsoSettings = () => {
  const qc = useQueryClient();
  return useMutation<SsoSettings, ApiError, { version: number } & SsoSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put('/settings/sso', { version, body }), onSettled: () => refresh(qc, 'sso-settings', 'sso-public'),
  });
};
export const useDeleteSsoSettings = () => {
  const qc = useQueryClient();
  return useMutation<SsoSettings, ApiError, { version: number; reason: string }>({
    mutationFn: ({ version, reason }) => api.del<SsoSettings>('/settings/sso', { version, body: { reason } }),
    onSettled: () => refresh(qc, 'sso-settings', 'sso-public'),
  });
};
export const useTestSsoConnection = () => {
  return useMutation<SsoTestResult, ApiError, { provider: 'oidc' | 'saml' | 'scim' | 'ldap' }>({
    mutationFn: (body) => api.post<SsoTestResult>('/settings/sso/test-connection', { body }),
  });
};
export const useSetLoginPage = () => {
  const qc = useQueryClient();
  return useMutation<LoginPage, ApiError, { version: number } & LoginPageInput>({
    mutationFn: ({ version, ...body }) => api.put('/settings/login-page', { version, body }), onSettled: () => refresh(qc, 'login-page', 'login-page-public'),
  });
};
/** 0.15.828 (migration 0828): the background images of the sign-in page (slots 1 to 6). Upload enables; hide never deletes. */
export const usePutLoginBackground = () => {
  const qc = useQueryClient();
  return useMutation<LoginPage, ApiError, { slot: number; version?: number; file: File; reason: string }>({
    mutationFn: ({ slot, version, file, reason }) => {
      const fd = new FormData(); fd.append('file', file); fd.append('reason', reason);
      return api.put<LoginPage>(`/settings/login-page/background/${slot}`, { version, body: fd });
    },
    onSettled: () => refresh(qc, 'login-page', 'login-page-public'),
  });
};
export const useSetLoginBackgroundEnabled = () => {
  const qc = useQueryClient();
  return useMutation<LoginPage, ApiError, { slot: number; version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ slot, version, enabled, reason }) => api.patch<LoginPage>(`/settings/login-page/background/${slot}`, { version, body: { enabled, reason } }),
    onSettled: () => refresh(qc, 'login-page', 'login-page-public'),
  });
};
/** 0.15.190 (migration 0290): the admin lock keys (setting security.locks). Read by everyone, changed by a System Admin only, with a reason and a step-up. */
export const useSecurityLocks = () => useQuery({ queryKey: ['security-locks'], queryFn: () => api.get<SecurityLocks>('/settings/security-locks') });
export const useSetSecurityLocks = () => {
  const qc = useQueryClient();
  return useMutation<SecurityLocks, ApiError, { version: number; block_public_sharing: boolean; disable_export: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/security-locks', { version, body }), onSettled: () => refresh(qc, 'security-locks'),
  });
};
/** 0.15.893 (migration 0893, N-050): may the signed-in user open the security settings pages, and the per-role allowlist a System Admin manages. */
export const useSecurityPagesAccess = () => useQuery({ queryKey: ['security-pages-access'], queryFn: () => api.get<SecurityPagesAccess>('/settings/security-pages-access') });
export const useSecurityRoleAccess = () => useQuery({ queryKey: ['security-role-access'], queryFn: () => api.get<SecurityRoleAccess>('/settings/security-role-access') });
export const useSetSecurityRoleAccess = () => {
  const qc = useQueryClient();
  return useMutation<SecurityRoleAccess, ApiError, { version: number; allowed_role_ids: string[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/security-role-access', { version, body }), onSettled: () => refresh(qc, 'security-role-access', 'security-pages-access'),
  });
};
/** 0.15.193 (migration 0293): the download lock categories (setting security.download_locks): templates, uploaded files, generated documents. */
export const useDownloadLocks = () => useQuery({ queryKey: ['download-locks'], queryFn: () => api.get<DownloadLocks>('/settings/download-locks') });
export const useSetDownloadLocks = () => {
  const qc = useQueryClient();
  return useMutation<DownloadLocks, ApiError, { version: number; templates: boolean; uploaded_files: boolean; generated_documents: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/download-locks', { version, body }), onSettled: () => refresh(qc, 'download-locks'),
  });
};
/** Guest access (migration 0872, setting security.guest_access): view-only accounts with an end date. System Admin only; every action asks a reason and a fresh step-up. */
export const useGuestAccess = () => useQuery({ queryKey: ['guest-access-setting'], queryFn: () => api.get<GuestAccessSetting>('/settings/guest-access') });
export const useSetGuestAccess = () => {
  const qc = useQueryClient();
  return useMutation<GuestAccessSetting, ApiError, { version: number; enabled: boolean; max_days: number; default_days: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/guest-access', { version, body }), onSettled: () => refresh(qc, 'guest-access-setting'),
  });
};
/** Contractors/vendors gateway (migration 12708, setting security.external_gateway): external identities bound to a contractors-register company. System Admin only; off by default; MFA always required. */
interface ExternalGatewaySetting { enabled: boolean; invite_ttl_hours: number; default_assignment_days: number; max_assignment_days: number; require_mfa: boolean; version: number; can_edit: boolean }
interface ExternalIdentity { user_id: string; display_name: string; email: string; party_id: string; party_name: string; kind: string; role_code: string; status: string; open_assignments: number }
interface ExternalInvitation { id: string; email: string; party_name: string; kind: string; role_code: string; status: string; expires_at: string }
export const useExternalGateway = () => useQuery({ queryKey: ['external-gateway-setting'], queryFn: () => api.get<ExternalGatewaySetting>('/settings/external-gateway') });
export const useSetExternalGateway = () => {
  const qc = useQueryClient();
  return useMutation<ExternalGatewaySetting, ApiError, { version: number; enabled: boolean; invite_ttl_hours: number; default_assignment_days: number; max_assignment_days: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/external-gateway', { version, body }), onSettled: () => refresh(qc, 'external-gateway-setting'),
  });
};
export const useExternalIdentities = (enabled = true) => useQuery({ queryKey: ['external-identities'], enabled, queryFn: () => api.get<{ items: ExternalIdentity[] }>('/external-gateway/identities').then((r) => r.items) });
export const useExternalInvitations = (enabled = true) => useQuery({ queryKey: ['external-invitations'], enabled, queryFn: () => api.get<{ items: ExternalInvitation[] }>('/external-gateway/invitations').then((r) => r.items) });
export const useInviteExternal = () => {
  const qc = useQueryClient();
  return useMutation<ExternalInvitation, ApiError, { email: string; display_name: string; party_id: string; kind: 'contractor' | 'supplier'; reason: string }>({
    mutationFn: (body) => api.post('/external-gateway/invitations', { body }), onSettled: () => refresh(qc, 'external-invitations'),
  });
};
export const useSetExternalIdentity = () => {
  const qc = useQueryClient();
  return useMutation<ExternalIdentity, ApiError, { user_id: string; status: 'active' | 'suspended' | 'revoked'; reason: string }>({
    mutationFn: ({ user_id, ...body }) => api.post(`/external-gateway/identities/${user_id}/status`, { body }), onSettled: () => refresh(qc, 'external-identities'),
  });
};
export const useGuests = (enabled = true) => useQuery({ queryKey: ['guests'], enabled, queryFn: () => api.get<{ items: Guest[] }>('/guests').then((r) => r.items) });
export const useCreateGuest = () => {
  const qc = useQueryClient();
  return useMutation<{ guest: Guest; temporary_password: string }, ApiError, { email: string; display_name: string; regions: number[]; modules: string[]; days: number; note?: string; reason: string }>({
    mutationFn: (body) => api.post('/guests', { body }), onSettled: () => refresh(qc, 'guests'),
  });
};
export const useExtendGuest = () => {
  const qc = useQueryClient();
  return useMutation<Guest, ApiError, { user_id: string; expires_at: string; reason: string }>({
    mutationFn: ({ user_id, ...body }) => api.post(`/guests/${user_id}/expiry`, { body }), onSettled: () => refresh(qc, 'guests'),
  });
};
export const useEndGuest = () => {
  const qc = useQueryClient();
  return useMutation<Guest, ApiError, { user_id: string; reason: string }>({
    mutationFn: ({ user_id, reason }) => api.post(`/guests/${user_id}/end`, { body: { reason } }), onSettled: () => refresh(qc, 'guests'),
  });
};

/** 0.15.191 (migration 0291): support access (setting security.support_access) and the support grants. System Admin only; a grant is a time-limited delegation. */
export const useSupportAccess = () => useQuery({ queryKey: ['support-access-setting'], queryFn: () => api.get<SupportAccessSetting>('/settings/support-access') });
export const useSetSupportAccess = () => {
  const qc = useQueryClient();
  return useMutation<SupportAccessSetting, ApiError, { version: number; enabled: boolean; max_hours: number; default_hours: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/support-access', { version, body }), onSettled: () => refresh(qc, 'support-access-setting'),
  });
};
export const useSupportGrants = (enabled = true) => useQuery({ queryKey: ['support-grants'], enabled, queryFn: () => api.get<{ items: Delegation[] }>('/support-access').then((r) => r.items) });
export const useGrantSupport = () => {
  const qc = useQueryClient();
  return useMutation<Delegation, ApiError, { to_user_id: string; rights: string[]; hours?: number; reason: string }>({
    mutationFn: (body) => api.post('/support-access', { body }), onSettled: () => refresh(qc, 'support-grants'),
  });
};
export const useRevokeSupport = () => {
  const qc = useQueryClient();
  return useMutation<Delegation, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/support-access/${id}/revoke`, { body: { reason } }), onSettled: () => refresh(qc, 'support-grants'),
  });
};
export const useRevokeAllSupport = () => {
  const qc = useQueryClient();
  return useMutation<{ revoked: number }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/support-access/revoke-all', { body }), onSettled: () => refresh(qc, 'support-grants'),
  });
};
/** 0.15.192 (migration 0292): the new-device email code (setting security.new_device_code) and its recovery path. System Admin only. */
export const useNewDeviceCode = () => useQuery({ queryKey: ['new-device-code-setting'], queryFn: () => api.get<NewDeviceCodeSetting>('/settings/new-device-code') });
export const useSetNewDeviceCode = () => {
  const qc = useQueryClient();
  return useMutation<NewDeviceCodeSetting, ApiError, { version: number; enabled: boolean; code_minutes: number; include_admins: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/new-device-code', { version, body }), onSettled: () => refresh(qc, 'new-device-code-setting'),
  });
};
export const useBypassNewDevice = () =>
  useMutation<{ until: string }, ApiError, { user_id: string; minutes?: number; reason: string }>({ mutationFn: (body) => api.post('/settings/new-device-code/bypass', { body }) });

/** 0.15.232 (migration 0243): the workspace logo of the identity. Uploading always enables it; hiding keeps the row (hide never delete). */
export const usePutUiLogo = () => {
  const qc = useQueryClient();
  return useMutation<UiAsset, ApiError, { file: File; reason: string; version: number | null }>({
    mutationFn: ({ file, reason, version }) => {
      const f = new FormData();
      f.append('file', file);
      f.append('reason', reason);
      return api.put('/settings/identity/logo', version === null ? { body: f } : { body: f, version });
    },
    onSettled: () => refresh(qc, 'ui-identity', 'me', 'my-profile'),
  });
};
export const useSetUiLogoEnabled = () => {
  const qc = useQueryClient();
  return useMutation<UiAsset, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.patch('/settings/identity/logo', { version, body }),
    onSettled: () => refresh(qc, 'ui-identity', 'me', 'my-profile'),
  });
};
/** 0.15.232 (0243): where the logo shows outside the app (sign-in pages, browser tab icon); both off by default. */
export const useSetUiLogoDisplay = () => {
  const qc = useQueryClient();
  return useMutation<UiAsset, ApiError, { version: number; show_on_login: boolean; use_as_favicon: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.patch('/settings/identity/logo/display', { version, body }),
    onSettled: () => refresh(qc, 'ui-identity', 'me', 'my-profile', 'ui-public-identity'),
  });
};
/** 0.15.920 (migration 0920): the product name (setting ui.product_name) of the browser tab title and the app manifest. Public read; a System Admin changes it. */
export const useSetUiProductName = () => {
  const qc = useQueryClient();
  return useMutation<UiProductName, ApiError, { version: number; name: string; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/identity/product-name', { version, body }),
    onSettled: () => refresh(qc, 'ui-product-name'),
  });
};
/** 0.15.312 (migration 0402): the operational limits (setting ops.limits). Read by everyone, changed by a System Admin only, with a reason and a step-up. */
export const useOpsLimits = () => useQuery({ queryKey: ['ops-limits'], queryFn: () => api.get<OpsLimits>('/settings/ops-limits') });
export const useSetOpsLimits = () => {
  const qc = useQueryClient();
  return useMutation<OpsLimits, ApiError, { version: number; values: Record<string, number>; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/ops-limits', { version, body }), onSettled: () => refresh(qc, 'ops-limits'),
  });
};
/** 0.15.829 (migration 0829): the training mode banner (setting ui.training_mode). Every signed-in user reads it; a System Admin changes it. */
export const useTrainingMode = () => useQuery({ queryKey: ['training-mode'], queryFn: () => api.get<TrainingMode>('/settings/training-mode'), staleTime: 60_000 });

/** 0.15.899 (N-092, read-only part; migration 0899): access transparency. */
export const useAccessExplanation = (userId: string | null, module: string, action: string) => useQuery({
  queryKey: ['access-explanation', userId, module, action],
  queryFn: () => api.get<AccessExplanation>('/settings/access-explanation', { query: { user_id: userId!, module, action } }),
  enabled: !!userId && !!module && !!action,
});
export const useAccessReview = (module: string | null) => useQuery({
  queryKey: ['access-review', module],
  queryFn: () => api.get<AccessReview>('/settings/access-review', { query: { module: module! } }),
  enabled: !!module,
});
export const useViewLogSettings = () => useQuery({ queryKey: ['view-log-settings'], queryFn: () => api.get<ViewLogSettings>('/settings/view-log-settings') });
export const useSetViewLogSettings = () => {
  const qc = useQueryClient();
  return useMutation<ViewLogSettings, ApiError, { version: number; entity_types: string[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/view-log-settings', { version, body }), onSettled: () => refresh(qc, 'view-log-settings', 'view-log'),
  });
};
export const useViewLog = (entityType: string | null) => useQuery({
  queryKey: ['view-log', entityType],
  queryFn: () => api.get<ViewLog>('/settings/view-log', { query: { entity_type: entityType ?? undefined } }),
});
export const useSetTrainingMode = () => {
  const qc = useQueryClient();
  return useMutation<TrainingMode, ApiError, { version: number; on: boolean; text_en: string; text_ar: string; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/training-mode', { version, body }), onSettled: () => refresh(qc, 'training-mode'),
  });
};
/** 0.15.194 (migration 0294): passkeys as an alternative second step (setting security.passkeys), the own passkeys, and the admin recovery. */
export const usePasskeySetting = () => useQuery({ queryKey: ['passkey-setting'], queryFn: () => api.get<PasskeySetting>('/settings/passkeys') });
export const useSetPasskeys = () => {
  const qc = useQueryClient();
  return useMutation<PasskeySetting, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/passkeys', { version, body }), onSettled: () => refresh(qc, 'passkey-setting', 'my-passkeys'),
  });
};
export const useMyPasskeys = () => useQuery({ queryKey: ['my-passkeys'], queryFn: () => api.get<MyPasskeys>('/me/passkeys') });
export const usePasskeyRegisterOptions = () => useMutation<Record<string, unknown>, ApiError, void>({ gcTime: 0, mutationFn: () => api.post('/me/passkeys/register/options') });
export const usePasskeyRegisterVerify = () => {
  const qc = useQueryClient();
  return useMutation<PasskeyItem, ApiError, { label: string; response: Record<string, unknown> }>({ mutationFn: (body) => api.post('/me/passkeys/register/verify', { body }), onSettled: () => refresh(qc, 'my-passkeys') });
};
export const useRemovePasskey = () => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({ mutationFn: (id) => api.del(`/me/passkeys/${id}`), onSettled: () => refresh(qc, 'my-passkeys') });
};
export const useAdminRevokePasskeys = (userId: string) =>
  useMutation<{ revoked: number }, ApiError, { reason: string }>({ mutationFn: (body) => api.post(`/users/${userId}/passkeys/revoke`, { body }) });
/** 0.15.206 (migration 0307): who sees the restricted financial summary card of the dashboard. */
export const useFinanceReaders = () => useQuery({ queryKey: ['dash-finance-readers'], queryFn: () => api.get<DashboardFinanceReaders>('/settings/dashboard-finance-readers') });
export const useSetFinanceReaders = () => {
  const qc = useQueryClient();
  return useMutation<DashboardFinanceReaders, ApiError, { version: number; enabled: boolean; role_codes: string[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/dashboard-finance-readers', { version, body }), onSettled: () => refresh(qc, 'dash-finance-readers', 'dashboard-ops'),
  });
};
export const useImportsSettings = () => useQuery({ queryKey: ['imports-settings'], queryFn: () => api.get<ImportsSettings>('/settings/imports') });
export const useSetImportsSettings = () => {
  const qc = useQueryClient();
  return useMutation<ImportsSettings, ApiError, { version: number; async_rows: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/imports', { version, body }), onSettled: () => refresh(qc, 'imports-settings'),
  });
};

/** 0.15.322 (D49 part 3): the upload policy of the imports (imports.upload_policy): enforce (default) or accept_incomplete. Read by everyone; changed like the threshold. */
export type ImportsUploadPolicy = import('./schema').components['schemas']['ImportsUploadPolicy'];
export const useImportsUploadPolicy = () => useQuery({ queryKey: ['imports-upload-policy'], queryFn: () => api.get<ImportsUploadPolicy>('/settings/imports/upload-policy') });
export const useSetImportsUploadPolicy = () => {
  const qc = useQueryClient();
  return useMutation<ImportsUploadPolicy, ApiError, { version: number; policy: ImportsUploadPolicy['policy']; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/imports/upload-policy', { version, body }), onSettled: () => refresh(qc, 'imports-upload-policy'),
  });
};

/** 10910 (Excel security items 4-9): signed identity, allowlist/limits, worker, scan, rate, retention, audit. */
type ExcelSecuritySettings = {
  [K in 'enabled' | 'require_signed_template' | 'allow_legacy_unsigned' | 'accept_compatible_versions'
    | 'worker_enabled' | 'virus_scan_required' | 'audit_rejections' | 'audit_acceptances']: boolean;
} & {
  [K in 'compatible_version_lag' | 'max_file_bytes' | 'max_uncompressed_bytes' | 'max_entries'
    | 'max_sheets' | 'max_rows_per_sheet' | 'max_columns_per_sheet' | 'max_cell_chars' | 'max_cells_total'
    | 'worker_timeout_ms' | 'worker_cpu_ms' | 'worker_memory_mb' | 'worker_rss_mb' | 'worker_max_concurrent'
    | 'worker_queue_max' | 'worker_queue_timeout_ms' | 'rate_limit_per_minute'
    | 'download_rate_limit_per_minute' | 'retention_days']: number;
} & {
  scan_failure: 'fail_closed' | 'fail_open';
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
};
export const useExcelSecuritySettings = () => useQuery({ queryKey: ['excel-security-settings'], queryFn: () => api.get<ExcelSecuritySettings>('/settings/imports/excel-security') });
export const useSetExcelSecuritySettings = () => {
  const qc = useQueryClient();
  return useMutation<ExcelSecuritySettings, ApiError, { version: number; reason: string } & Omit<ExcelSecuritySettings, 'updated_at' | 'updated_by' | 'version' | 'can_edit'>>({
    mutationFn: ({ version, ...body }) => api.put('/settings/imports/excel-security', { version, body }), onSettled: () => refresh(qc, 'excel-security-settings'),
  });
};

/** 0.15.931 (DI-2): the score thresholds of the data intake match engine (imports.match), and a test of written names against the engine (templates edit for all regions). */
type ImportsMatch = import('./schema').components['schemas']['ImportsMatch'];
type ImportsMatchTest = import('./schema').components['schemas']['ImportsMatchTest'];
export const useImportsMatch = () => useQuery({ queryKey: ['imports-match'], queryFn: () => api.get<ImportsMatch>('/settings/imports/match') });
export const useSetImportsMatch = () => {
  const qc = useQueryClient();
  return useMutation<ImportsMatch, ApiError, { version: number; auto: number; review: number; gap: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/imports/match', { version, body }), onSettled: () => refresh(qc, 'imports-match'),
  });
};
export const useTestImportsMatch = () =>
  useMutation<ImportsMatchTest, ApiError, { kind: 'site' | 'contractor' | 'user'; values: string[] }>({ mutationFn: (body) => api.post('/settings/imports/match/test', { body }) });

/** 0.15.203 (P3): the notice of a new template version (templates.change_notice). Read by everyone; changed by a System Admin or an all-regions delegate of settings, with a reason. */
export const useTemplateNoticeSettings = () => useQuery({ queryKey: ['template-notice-settings'], queryFn: () => api.get<TemplateChangeNotice>('/settings/template-change-notice') });
export const useSetTemplateNoticeSettings = () => {
  const qc = useQueryClient();
  return useMutation<TemplateChangeNotice, ApiError, { version: number; enabled: boolean; days: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/template-change-notice', { version, body }), onSettled: () => refresh(qc, 'template-notice-settings'),
  });
};

/** 0.15.1: the shared layout of the side menu (nav.layout). Read by everyone; changed by a System Admin or an all-regions delegate of settings, with a reason. */
export const useNavLayout = (enabled = true) =>
  useQuery({ queryKey: ['nav-layout'], queryFn: () => api.get<NavLayoutSetting>('/settings/nav-layout'), enabled, staleTime: 60_000 });
export const useSetNavLayout = () => {
  const qc = useQueryClient();
  return useMutation<NavLayoutSetting, ApiError, { version: number; layout: NavLayoutT | null; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/nav-layout', { version, body }),
    onSuccess: (data) => qc.setQueryData(['nav-layout'], data),
    onSettled: () => refresh(qc, 'nav-layout'),
  });
};

// ---------------------------------------------------------------- rules
export const useFreeze = () => useQuery({ queryKey: ['freeze'], queryFn: () => api.get<StructuralFreeze>('/settings/structural-freeze') });
export const useLiftFreeze = () => {
  const qc = useQueryClient();
  return useMutation<StructuralFreeze, ApiError, { version: number; reason: string; confirm_text: string }>({
    mutationFn: ({ version, ...body }) => api.post('/settings/structural-freeze/lift', { version, body }), onSettled: () => refresh(qc, 'freeze'),
  });
};
/** Set the window of the structural freeze; after a lift this locks again (0.15.16). */
export const useSetFreeze = () => {
  const qc = useQueryClient();
  return useMutation<StructuralFreeze, ApiError, { version: number; starts_on: string; ends_on: string; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/structural-freeze', { version, body }), onSettled: () => { void refresh(qc, 'freeze'); },
  });
};
export const useDlp = () => useQuery({ queryKey: ['dlp'], queryFn: () => api.get<DlpSettings>('/settings/dlp') });
export const usePublishDlp = () => {
  const qc = useQueryClient();
  return useMutation<DlpVersion, ApiError, DlpVersionInput>({ mutationFn: (body) => api.post('/settings/dlp/versions', { body }), onSettled: () => refresh(qc, 'dlp') });
};
export const useIdle = () => useQuery({ queryKey: ['idle'], queryFn: () => api.get<IdleTaskAlertSetting>('/settings/idle-task-alert') });
export const useSetIdle = () => {
  const qc = useQueryClient();
  return useMutation<IdleTaskAlertSetting, ApiError, { version: number; enabled: boolean; working_days: number; reason: string }, Snap>({
    mutationFn: ({ version, ...body }) => api.put('/settings/idle-task-alert', { version, body }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ['idle'] });
      const before = qc.getQueryData<IdleTaskAlertSetting>(['idle']);
      qc.setQueryData(['idle'], { ...before, enabled: v.enabled, working_days: v.working_days });
      return { rollback: () => qc.setQueryData(['idle'], before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'idle'),
  });
};

// ---------------------------------------------------------------- team / scope match of Procurement (0.9.1, Q97)
export const useTeamScopeMatch = () => useQuery({ queryKey: ['teamScopeMatch'], queryFn: () => api.get<TeamScopeMatch>('/settings/team-scope-match') });
// 0.15.84: the read-only GECOL / HLC counts (Settings > Data > GECOL / HLC counts)
export const useGecolHlcCounts = () => useQuery({ queryKey: ['gecolHlcCounts'], queryFn: () => api.get<GecolHlcCounts>('/reports/gecol-hlc-counts') });
// 0.12.9 (P4b): the contractor rules and the two reports
export const useContractorRules = () => useQuery({ queryKey: ['contractorRules'], queryFn: () => api.get<ContractorRules>('/settings/contractor-rules') });
export const useSetContractorRules = () => {
  const qc = useQueryClient();
  return useMutation<ContractorRules, ApiError, { version: number; body: ContractorRulesInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/contractor-rules', { version, body }), onSettled: () => refresh(qc, 'contractorRules'),
  });
};
export const useContractorPerformance = (enabled = true) =>
  useQuery({ queryKey: ['contractorPerformance'], enabled, retry: false, queryFn: () => api.get<ContractorPerformanceReport>('/reports/contractor-performance') });
export const useContractorPerfThresholds = () => useQuery({ queryKey: ['contractorPerfThresholds'], queryFn: () => api.get<ContractorPerformanceThresholds>('/settings/contractor-performance') });
export const useSetContractorPerfThresholds = () => {
  const qc = useQueryClient();
  return useMutation<ContractorPerformanceThresholds, ApiError, { version: number; body: { reason: string; thresholds: ContractorPerformanceSettings } }>({
    mutationFn: ({ version, body }) => api.put('/settings/contractor-performance', { version, body }),
    onSettled: () => { refresh(qc, 'contractorPerfThresholds'); void qc.invalidateQueries({ queryKey: ['contractorPerformance'] }); },
  });
};
export const useTeamScopeMismatch = (enabled = true) =>
  useQuery({ queryKey: ['teamScopeMismatch'], enabled, retry: false, queryFn: () => api.get<TeamScopeMismatchReport>('/reports/team-scope-mismatch') });
export const useContractorsCompleteness = (enabled = true) =>
  useQuery({ queryKey: ['contractorsCompleteness'], enabled, retry: false, queryFn: () => api.get<ContractorsCompletenessReport>('/reports/contractors-completeness') });
export const useSetTeamScopeMatch = () => {
  const qc = useQueryClient();
  return useMutation<TeamScopeMatch, ApiError, { version: number; body: TeamScopeMatchInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/team-scope-match', { version, body }), onSettled: () => refresh(qc, 'teamScopeMatch'),
  });
};

// ---------------------------------------------------------------- notification policy and retention
export const usePolicy = () => useQuery({ queryKey: ['policy'], queryFn: () => api.get<NotificationPolicy>('/settings/notification-policy') });
export const useCatalogue = () => useQuery({ queryKey: ['notification-catalogue'], staleTime: Infinity, queryFn: () => api.get<{ items: NotificationTypeDef[] }>('/settings/notification-policy/catalogue').then((r) => r.items) });
export const useSetPolicy = () => {
  const qc = useQueryClient();
  return useMutation<NotificationPolicy, ApiError, { version: number; body: NotificationPolicyInput }>({
    mutationFn: ({ version, body }) => api.put('/settings/notification-policy', { version, body }), onSettled: () => refresh(qc, 'policy'),
  });
};
/** ENG-24 (3030): the unified notifications switch, off by default; System Admin only, a reason, a step-up and If-Match; the database audits. */
export const useNotificationsModule = () => useQuery({ queryKey: ['notifications-module'], queryFn: () => api.get<NotificationsModule>('/settings/notifications-module') });
export const useNotificationIntelligence = () => useQuery({ queryKey: ['notification-intelligence'], queryFn: () => api.get<NotificationIntelligenceState>('/settings/notification-intelligence') });
export const useSetNotificationIntelligence = () => {
  const qc = useQueryClient();
  return useMutation<NotificationIntelligenceState, ApiError, Omit<NotificationIntelligenceState, 'updated_at' | 'updated_by' | 'can_edit' | 'items' | 'fatigue'> & { reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/notification-intelligence', { version, body }), onSettled: () => refresh(qc, 'notification-intelligence'),
  });
};
export const useSaveNotificationsModule = () => {
  const qc = useQueryClient();
  return useMutation<NotificationsModule, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, enabled, reason }) => api.put<NotificationsModule>('/settings/notifications-module', { version, body: { enabled, reason } }),
    onSettled: () => refresh(qc, 'notifications-module'),
  });
};
export const useLegalHold = () => useQuery({ queryKey: ['legal-hold'], queryFn: () => api.get<LogLegalHold>('/settings/log-legal-hold') });
export const useSetLegalHold = () => {
  const qc = useQueryClient();
  return useMutation<LogLegalHold, ApiError, { version: number; body: LogLegalHoldInput }>({
    mutationFn: ({ version, body }) => api.put('/settings/log-legal-hold', { version, body }), onSettled: () => refresh(qc, 'legal-hold', 'retention', 'notifications'),
  });
};
export const useRetention = () => useQuery({ queryKey: ['retention'], queryFn: () => api.get<LogRetention>('/settings/log-retention') });
export const useSetRetention = () => {
  const qc = useQueryClient();
  return useMutation<LogRetention, ApiError, { version: number; body: LogRetentionInput }>({
    mutationFn: ({ version, body }) => api.put('/settings/log-retention', { version, body }), onSettled: () => refresh(qc, 'retention', 'notifications'),
  });
};

// ---------------------------------------------------------------- staff visibility
export const useStaffVisibility = () => useQuery({ queryKey: ['staff-visibility'], queryFn: () => api.get<StaffVisibility>('/staff-registry/visibility') });
export const useSetStaffVisibility = () => {
  const qc = useQueryClient();
  return useMutation<StaffVisibility, ApiError, { version: number; fields: StaffVisibility['fields']; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/staff-registry/visibility', { version, body }), onSettled: () => refresh(qc, 'staff-visibility', 'staff'),
  });
};
export const useHideStaffFields = () => {
  const qc = useQueryClient();
  // PATCH /staff-registry/{employee_id} needs If-Match (contract): the row version is read from the card first.
  return useMutation<unknown, ApiError, { employee_id: string; hidden_fields: ('email' | 'phone')[]; reason: string }>({
    mutationFn: async ({ employee_id, ...body }) => {
      const card = await api.get<StaffCard>(`/staff-registry/${employee_id}`);
      return api.patch(`/staff-registry/${employee_id}`, { version: card.version, body });
    },
    onSettled: () => refresh(qc, 'staff'),
  });
};

// ---------------------------------------------------------------- staff registry admin (list/create/edit, 9102)
export type StaffRow = StaffCard & { notes?: string | null; main_role?: string | null };
type StaffListQuery = { q?: string; team?: string; region?: string; status?: string; limit?: number; cursor?: number };
export const useStaffRegistry = (p: StaffListQuery) =>
  useQuery({ queryKey: ['staff-registry', p], placeholderData: keepPreviousData, queryFn: () => api.get<Page<StaffRow> & { page: { total?: number } }>('/staff-registry', { query: { q: p.q || undefined, team: p.team || undefined, region: p.region || undefined, status: p.status || undefined, limit: p.limit ?? 50, cursor: p.cursor || undefined } }) });
export const useCreateStaff = () => {
  const qc = useQueryClient();
  return useMutation<StaffRow, ApiError, Record<string, unknown> & { reason: string }>({
    mutationFn: (body) => api.post('/staff-registry', { body }),
    onSettled: () => refresh(qc, 'staff-registry', 'staff'),
  });
};
type StaffImportRow = { row_no: number; employee_id: string; action: 'new' | 'changed' | 'unchanged' | 'error'; errors: { field: string; code: string; message: string }[] };
export type StaffImportResult = { batch_id: string | null; applied: boolean; template_id: string; template_version: number; summary: { new: number; changed: number; unchanged: number; error: number }; rows: StaffImportRow[] };
type StaffBulkResult = { bulk_action_id: string; summary: { requested: number; done: number; skipped: number; failed: number }; done: { employee_id: string; version: number; already_inactive: boolean; sessions_revoked: number }[]; skipped: { employee_id: string; code: string; message: string }[]; failed: { employee_id: string; code: string; message: string }[] };
/** Deactivate or reactivate one row (9103): If-Match from the card version, reason, step-up; audited server side. */
export const useSetStaffStatus = () => {
  const qc = useQueryClient();
  return useMutation<StaffRow, ApiError, { employee_id: string; status: 'active' | 'inactive'; reason: string }>({
    mutationFn: async ({ employee_id, status, reason }) => {
      const card = await api.get<StaffCard>(`/staff-registry/${employee_id}`);
      return api.post(`/staff-registry/${employee_id}/${status === 'inactive' ? 'deactivate' : 'reactivate'}`, { version: card.version, body: { reason } });
    },
    onSettled: () => refresh(qc, 'staff-registry', 'staff'),
  });
};
/** Bulk deactivation (9103): one step-up covers the batch; done/skipped/failed come back listed. */
export const useBulkDeactivateStaff = () => {
  const qc = useQueryClient();
  return useMutation<StaffBulkResult, ApiError, { employee_ids: string[]; reason: string }>({
    mutationFn: (body) => api.post('/staff-registry/bulk-deactivate', { body }),
    onSettled: () => refresh(qc, 'staff-registry', 'staff'),
  });
};
/** TPL-STAFF import (9103): preview diffs without writing; apply imports the valid rows only. */
export const useImportStaff = () => {
  const qc = useQueryClient();
  return useMutation<StaffImportResult, ApiError, { file: File; mode: 'preview' | 'apply'; reason?: string }>({
    mutationFn: ({ file, mode, reason }) => {
      const fd = new FormData(); fd.append('file', file); fd.append('mode', mode);
      if (reason) fd.append('reason', reason);
      return api.post('/staff-registry/import', { body: fd });
    },
    onSettled: () => refresh(qc, 'staff-registry', 'staff'),
  });
};
export const downloadStaffTemplate = () => downloadFile('/staff-registry/import/template');
export const useSaveStaff = () => {
  const qc = useQueryClient();
  // PATCH /staff-registry/{employee_id} needs If-Match (contract): the row version is read from the card first.
  return useMutation<unknown, ApiError, { employee_id: string; patch: Record<string, unknown>; reason: string }>({
    mutationFn: async ({ employee_id, patch, reason }) => {
      const card = await api.get<StaffCard>(`/staff-registry/${employee_id}`);
      return api.patch(`/staff-registry/${employee_id}`, { version: card.version, body: { ...patch, reason } });
    },
    onSettled: () => refresh(qc, 'staff-registry', 'staff'),
  });
};

// ---------------------------------------------------------------- security log, integrity, sessions
export type SecFilter = { from: string; to: string; event: string[]; outcome: string; q: string };
export const useSecurityLog = (f: SecFilter, adv?: string) =>
  useQuery({
    queryKey: ['security-log', f, adv ?? ''],
    queryFn: () => api.get<Page<SecurityLogEntry> & { page: { filter_window?: { rows: number; full: boolean } } }>('/security-log', { query: { from: f.from ? `${f.from}T00:00:00Z` : '', to: f.to ? `${f.to}T23:59:59Z` : '', event: f.event.join(','), outcome: f.outcome, q: f.q, filter: adv || undefined } }).then((r) => Object.assign(r.items, { windowFull: r.page.filter_window?.full === true })),
  });
const verifyIntegrity = (log: 'audit' | 'security') => api.get<LogIntegrity>(`/${log}-log/integrity`);
export const useVerifyIntegrity = () => useMutation<LogIntegrity, ApiError, 'audit' | 'security'>({ mutationFn: verifyIntegrity });

/** Starts the CSV export and polls its job; resolves with the downloaded file name. */
export async function exportSecurityLog(f: SecFilter, onStart?: () => void) {
  const job = await api.post<Job>('/security-log/exports', {
    idempotencyKey: crypto.randomUUID(),
    body: { ...(f.from ? { from: `${f.from}T00:00:00Z` } : {}), ...(f.to ? { to: `${f.to}T23:59:59Z` } : {}), ...(f.event.length ? { event: f.event } : {}), ...(f.outcome ? { outcome: f.outcome } : {}), ...(f.q ? { q: f.q } : {}) },
  });
  onStart?.();
  for (let i = 0; i < 30; i++) {
    const j = await api.get<Job>(`/jobs/${job.id}`);
    if (j.status === 'failed') throw new ApiError(500, j.error ?? ({ type: 'about:blank', title: 'Export failed', status: 500, code: 'unknown' } as never));
    if (j.status === 'done' && j.result_file_id) return downloadFile(`/files/${j.result_file_id}/download`);
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('export timeout');
}

/** Polls every 15 s with X-Workspace-Live so the poll never counts as activity (cannot extend the session). */
export const LIVE_POLL_MS = 15_000;
export const useActiveSessions = (f: { q: string; status: string }) =>
  useQuery({
    queryKey: ['sessions', f], refetchInterval: LIVE_POLL_MS, refetchIntervalInBackground: false,
    queryFn: () => api.get<Page<ActiveSession>>('/sessions/active', { query: f, headers: { 'X-Workspace-Live': '1' } }).then((r) => r.items),
  });
export function useRevokeSessions() {
  const qc = useQueryClient();
  return useMutation<SessionRevokeResult, ApiError, { session?: ActiveSession; user?: { id: string }; reason: string }, Snap>({
    mutationFn: ({ session, user, reason }) => api.post(session ? `/sessions/${session.session_id}/revoke` : `/users/${user!.id}/sessions/revoke`, { body: { reason } }),
    onMutate: async ({ session, user }) => {
      await qc.cancelQueries({ queryKey: ['sessions'] });
      const snaps = qc.getQueriesData<ActiveSession[]>({ queryKey: ['sessions'] });
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, d.filter((s) => (session ? s.session_id !== session.session_id : s.user.id !== user!.id || s.is_current))));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'sessions'),
  });
}

// ---------------------------------------------------------------- users: deactivate, delete, restore
export const useDeletedUsers = (enabled: boolean) => useQuery({ queryKey: ['users-deleted'], enabled, queryFn: () => api.get<Page<DeletedUser>>('/users/deleted').then((r) => r.items) });
export function useDeactivateUser() {
  const qc = useQueryClient();
  return useMutation<UserDetail, ApiError, { user: User; status: 'suspended' | 'disabled' | 'active'; reason: string }, Snap>({
    mutationFn: ({ user, status, reason }) => api.patch(`/users/${user.id}`, { version: user.version, body: { status, reason } }),
    onMutate: async ({ user, status }) => {
      await qc.cancelQueries({ queryKey: ['users'] });
      const snaps = qc.getQueriesData<Page<User>>({ queryKey: ['users'] });
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, { ...d, items: d.items.map((x) => (x.id === user.id ? { ...x, status } : x)) }));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'users', 'user', 'sessions', 'alerts', 'site-tasks', 'approvals', 'matrix'),
  });
}
export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation<DeletedUser, ApiError, { user: User; reason: string }, Snap>({
    mutationFn: ({ user, reason }) => api.post(`/users/${user.id}/delete`, { version: user.version, body: { reason } }),
    onMutate: async ({ user }) => {
      await qc.cancelQueries({ queryKey: ['users'] });
      const snaps = qc.getQueriesData<Page<User>>({ queryKey: ['users'] });
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, { ...d, items: d.items.filter((x) => x.id !== user.id) }));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'users', 'users-deleted', 'sessions', 'alerts', 'site-tasks', 'approvals', 'matrix'),
  });
}
export const useRestoreUser = () => {
  const qc = useQueryClient();
  return useMutation<UserDetail, ApiError, { user: DeletedUser; reason: string }>({
    mutationFn: ({ user, reason }) => api.post(`/users/${user.id}/restore`, { version: user.version, body: { reason } }),
    onSettled: () => refresh(qc, 'users', 'users-deleted', 'alerts', 'site-tasks', 'approvals', 'matrix'),
  });
};

/** 0.15.6: permanent delete of a soft-deleted user (System Admin, step-up, typed confirmation). */
export const usePurgeUser = () => {
  const qc = useQueryClient();
  return useMutation<PurgedUser, ApiError, { user: DeletedUser; reason: string; confirm_text: string }>({
    mutationFn: ({ user, reason, confirm_text }) => api.post(`/users/${user.id}/purge`, { body: { reason, confirm_text } }),
    onSettled: () => refresh(qc, 'users', 'users-deleted', 'staff', 'audit'),
  });
};

// ---------------------------------------------------------------- act on behalf (B12b choice 3)
export function useActOnBehalf() {
  const qc = useQueryClient();
  return useMutation<TransitionResultT, ApiError, { taskId: string; version: number; body: ActOnBehalfRequest }, Snap>({
    mutationFn: ({ taskId, version, body }) => api.post(`/tasks/${taskId}/act-on-behalf`, { version, body }),
    onMutate: async ({ taskId }) => hideAlerts<ReassignmentAlert>(qc, (a) => a.task.id !== taskId),
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refresh(qc, 'alerts', 'my-work', 'approvals', 'site-tasks', 'task'),
  });
}

// ---------------------------------------------------------------- SLA rule sets and weight sets (contract 0.2.6)
/** A body with the ETag it came with; the ETag goes back as If-Match on the next write. */
type Tagged<T> = { data: T; etag: number };
const tag = async <T,>(call: (o: RequestOptions) => Promise<T>, o: RequestOptions = {}): Promise<Tagged<T>> => {
  let etag = 0;
  const data = await call({ ...o, onHeaders: (h) => { etag = Number((h.get('ETag') ?? '').replace(/\D/g, '')); } });
  return { data, etag };
};

export const useSlaSets = () => useQuery({ queryKey: ['sla-sets'], queryFn: () => api.get<Page<SlaRuleSetSummary>>('/settings/sla-rule-sets').then((r) => r.items) });
export const useSlaSet = (id?: string) => useQuery({ queryKey: ['sla-set', id], enabled: !!id, queryFn: () => tag((o) => api.get<SlaRuleSet>(`/settings/sla-rule-sets/${id}`, o)) });
export const useCreateSlaDraft = () => {
  const qc = useQueryClient();
  return useMutation<SlaRuleSet, ApiError, { reason: string }>({ mutationFn: (body) => api.post('/settings/sla-rule-sets', { body }), onSettled: () => refresh(qc, 'sla-sets', 'sla-set') });
};
/** Saves changed rules; the rows change on screen at once and go back if the server refuses. */
export function useSaveSlaDraft(id: string) {
  const qc = useQueryClient();
  return useMutation<Tagged<SlaRuleSet>, ApiError, { etag: number; reason: string; rules: SlaTaskRule[] }, Snap>({
    mutationFn: ({ etag, reason, rules }) => tag((o) => api.patch<SlaRuleSet>(`/settings/sla-rule-sets/${id}`, { ...o, version: etag, body: { reason, rules } })),
    onMutate: async ({ rules }) => {
      await qc.cancelQueries({ queryKey: ['sla-set', id] });
      const before = qc.getQueryData<Tagged<SlaRuleSet>>(['sla-set', id]);
      if (before) qc.setQueryData(['sla-set', id], { ...before, data: { ...before.data, rules: before.data.rules.map((r) => rules.find((x) => x.task_code === r.task_code) ?? r) } });
      return { rollback: () => qc.setQueryData(['sla-set', id], before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSuccess: (res) => qc.setQueryData(['sla-set', id], res),
    onSettled: () => refresh(qc, 'sla-sets'),
  });
}
export const usePreviewSla = (id: string) => useMutation<SlaPublishPreview, ApiError, { effective_date: string }>({ mutationFn: (body) => api.post(`/settings/sla-rule-sets/${id}/preview`, { body }) });
// No optimistic flip here: the publish needs step-up and can be refused, and the dialog must stay open while it runs.
export function usePublishSla(id: string) {
  const qc = useQueryClient();
  return useMutation<SlaRuleSetPublishResult, ApiError, { etag: number; effective_date: string; reason: string; apply_to_open_tasks: boolean }>({
    mutationFn: ({ etag, ...body }) => api.post(`/settings/sla-rule-sets/${id}/publish`, { version: etag, idempotencyKey: crypto.randomUUID(), body }),
    onSettled: () => refresh(qc, 'sla-sets', 'sla-set', 'sla-rules'),
  });
}
/** Codes the start-event picker offers: tasks, milestones and gates of the workflow version in force. */
export const useStartEvents = () => useQuery({
  queryKey: ['start-events'], staleTime: Infinity,
  queryFn: async () => {
    const vs = (await api.get<{ items: WorkflowVersionSummary[] }>('/workflow/versions')).items;
    const cur = vs.find((v) => v.is_current) ?? vs[0];
    const [wf, td] = await Promise.all([api.get<WorkflowVersion>(`/workflow/versions/${cur.version}`), api.get<{ items: TaskDefinition[] }>('/settings/task-definitions', { query: { workflow_version: cur.version } })]);
    return { tasks: td.items, milestones: wf.milestones, gates: wf.gates };
  },
});

export const useWeightSetList = () => useQuery({ queryKey: ['weight-sets'], queryFn: () => api.get<{ items: WeightSet[] }>('/settings/weight-sets').then((r) => r.items) });
export const useWeightSet = (id?: string) => useQuery({ queryKey: ['weight-set', id], enabled: !!id, queryFn: () => tag((o) => api.get<WeightSet>(`/settings/weight-sets/${id}`, o)) });
export const useCreateWeightDraft = () => {
  const qc = useQueryClient();
  return useMutation<WeightSet, ApiError, { code: WeightSetCode; base_set_id?: string; reason: string }>({ mutationFn: (body) => api.post('/settings/weight-sets', { body }), onSettled: () => refresh(qc, 'weight-sets', 'weight-set') });
};
/** Saves the draft; the sets list shows the new weights at once and goes back if the server refuses. */
export function useSaveWeightDraft(id: string) {
  const qc = useQueryClient();
  return useMutation<Tagged<WeightSet>, ApiError, { etag: number; body: WeightSetInput }, Snap>({
    mutationFn: ({ etag, body }) => tag((o) => api.put<WeightSet>(`/settings/weight-sets/${id}`, { ...o, version: etag, body })),
    onMutate: async ({ body }) => {
      await qc.cancelQueries({ queryKey: ['weight-set', id] });
      const before = qc.getQueryData<Tagged<WeightSet>>(['weight-set', id]);
      if (before) qc.setQueryData(['weight-set', id], { ...before, data: { ...before.data, reason: body.reason, activities: body.activities.map((a) => ({ ...a, items: a.items ?? [] })) } });
      return { rollback: () => qc.setQueryData(['weight-set', id], before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSuccess: (res) => qc.setQueryData(['weight-set', id], res),
    onSettled: () => refresh(qc, 'weight-sets'),
  });
}
export const usePreviewWeights = (id: string) => useMutation<WeightSetPreview, ApiError, void>({ mutationFn: () => api.post(`/settings/weight-sets/${id}/preview`) });
export function usePublishWeights(id: string) {
  const qc = useQueryClient();
  return useMutation<WeightSetPublishResult, ApiError, { etag: number; effective_date: string; reason: string }>({
    mutationFn: ({ etag, ...body }) => api.post(`/settings/weight-sets/${id}/publish`, { version: etag, idempotencyKey: crypto.randomUUID(), body }),
    onSettled: () => refresh(qc, 'weight-sets', 'weight-set'),
  });
}

// 0.15.85: every task with its SLA status (Settings > SLA, "Tasks and their SLA") and the explicit "no SLA" choice
import type { SlaTaskList } from './types';
import type { TemplateChangeNotice } from './types';
export const useSlaTasks = () => useQuery({ queryKey: ['slaTasks'], queryFn: () => api.get<SlaTaskList>('/settings/sla-tasks') });
export const useSetSlaNoSla = () => {
  const qc = useQueryClient();
  return useMutation<{ task_code: string; is_none: boolean }, ApiError, { task: string; no_sla: boolean; reason: string }>({
    mutationFn: ({ task, no_sla, reason }) => api.put(`/settings/sla-tasks/${task}/no-sla`, { body: { no_sla, reason } }),
    onSettled: () => refresh(qc, 'slaTasks'),
  });
};
/** 0171 (contract 0.15.87): the editable map task code -> issue category and blocker reason, and the derived "stopped at" rows. */
export const useIssueTaskMap = () => useQuery({ queryKey: ['issueTaskMap'], queryFn: () => api.get<IssueTaskMapList>('/settings/issue-task-map') });
export const useSaveIssueTaskMap = () => {
  const qc = useQueryClient();
  return useMutation<IssueTaskMapItem, ApiError, { task: string; category: string; reason: string | null; is_active: boolean; why: string }>({
    mutationFn: ({ task, ...body }) => api.put(`/settings/issue-task-map/${task}`, { body }),
    onSettled: () => refresh(qc, 'issueTaskMap', 'issueStoppedRows'),
  });
};
export const useIssueStoppedRows = () => useQuery({ queryKey: ['issueStoppedRows'], queryFn: () => api.get<IssueStoppedRowList>('/issues/stopped-rows') });
export const useAlertRules = () => useQuery({ queryKey: ['alertRules'], queryFn: () => api.get<AlertRulesResponse>('/settings/alert-rules') });
export const useAlertRuleRuns = () => useQuery({ queryKey: ['alertRuleRuns'], queryFn: () => api.get<{ runs: AlertRuleRun[] }>('/settings/alert-rules/runs') });
export interface AlertRuleDryRun { rule_id: string; would_fire: number; notifications: number; targets: { period_key: string; target: string }[] }
export interface AlertRuleLog { runs: { run_at: string; fired: number }[]; fires: { fired_at: string; period_key: string; target: string }[] }
export const getAlertRuleDryRun = (id: string) => api.get<AlertRuleDryRun>(`/settings/alert-rules/${id}/dry-run`);
export const getAlertRuleLog = (id: string) => api.get<AlertRuleLog>(`/settings/alert-rules/${id}/log`);
export interface DeviationAlertScope { id: string; code: string; kind: string; enabled: boolean; project_id: string | null; exception_report_key: string; notification_type: string; link: string | null; last_test_status: string | null; last_test_at: string | null; last_test_detail: string | null; version: number }
export const getDeviationScope = (id: string) => api.get<DeviationAlertScope>(`/settings/alert-rules/${id}/deviation-scope`);
export const useSaveDeviationScope = () => { const qc = useQueryClient(); return useMutation<DeviationAlertScope, ApiError, { id: string; project_id: string | null; exception_report_key: string; notification_type: string; reason: string }>({ mutationFn: ({ id, ...body }) => api.put(`/settings/alert-rules/${id}/deviation-scope`, { body }), onSettled: () => refresh(qc, 'alertRules') }); };
export const useTestDeviationAlert = () => { const qc = useQueryClient(); return useMutation<DeviationAlertScope & { test_status: string; channels: string[] }, ApiError, { id: string; reason: string }>({ mutationFn: ({ id, ...body }) => api.post(`/settings/alert-rules/${id}/test-alert`, { body }), onSettled: () => refresh(qc, 'alertRules') }); };
export const useDeleteAlertRule = () => { const qc = useQueryClient(); return useMutation<{ id: string; deleted: boolean }, ApiError, { id: string; reason: string }>({ mutationFn: ({ id, reason }) => api.del(`/settings/alert-rules/${id}`, { body: { reason } }), onSettled: () => refresh(qc, 'alertRules') }); };
export const useCreateAlertRule = () => {
  const qc = useQueryClient();
  return useMutation<AlertRuleSaved, ApiError, AlertRuleInput & { reason: string }>({
    mutationFn: (body) => api.post('/settings/alert-rules', { body }),
    onSettled: () => refresh(qc, 'alertRules'),
  });
};
export const useUpdateAlertRule = () => {
  const qc = useQueryClient();
  return useMutation<AlertRuleSaved, ApiError, { id: string; version: number; body: AlertRuleInput & { reason: string } }>({
    mutationFn: ({ id, version, body }) => api.put(`/settings/alert-rules/${id}`, { version, body }),
    onSettled: () => refresh(qc, 'alertRules'),
  });
};

// ---------------------------------------------------------------- automation rules (I-1 stage 1, 0.15.4297, migration 4297): trigger + conditions + actions
type AutomationFlowsData = import('./schema').components['schemas']['AutomationFlowsResponse'];
export type AutomationFlowInput = import('./schema').components['schemas']['AutomationFlowInput'];
export type AutomationFlowPreview = import('./schema').components['schemas']['AutomationFlowPreview'];
export type AutomationFlowLog = import('./schema').components['schemas']['AutomationFlowLog'];
export const useAutomationFlows = () => useQuery({ queryKey: ['automationFlows'], queryFn: () => api.get<AutomationFlowsData>('/settings/automation-flows') });
export const getAutomationFlowPreview = (id: string) => api.get<AutomationFlowPreview>(`/settings/automation-flows/${id}/preview`);
export const getAutomationFlowLog = (id: string) => api.get<AutomationFlowLog>(`/settings/automation-flows/${id}/log`);

/** 999606 automation core (AUTO-13/21/22): unified list/log, converter, test-with-record, chain packs. */
export interface AutomationCoreRun { kind: string; code?: string; period_key?: string; target?: string; status?: string; reason?: string; detail?: string; correlation_id?: string; at?: string }
export interface AutomationChainPack { id: string; name_en: string; name_ar: string; description_en: string; description_ar: string; required_switches: string[]; registers: string[]; roles: string[]; jobs: string[]; links: string[]; readiness?: { ready: boolean; missing: { kind: string; key: string }[] } }
interface ChainPackParams { pack_id: string; instance_code: string; source_register: string | null; target_register: string | null; link_field: string | null; enabled_on_apply: boolean; reason?: string }
export const getAutomationAllRules = () => api.get<{ flows: unknown[]; alert_rules: unknown; link_triggers: unknown[]; recipes: unknown[] }>('/settings/automation-flows/core/all-rules');
export const getAutomationRunLog = () => api.get<{ runs: AutomationCoreRun[]; skipped_conditions: number }>('/settings/automation-flows/core/run-log');
export const retryAutomationRun = (correlation_id: string, reason: string) => api.post('/settings/automation-flows/core/run-log/retry', { body: { correlation_id, reason } });
export const convertLegacyRule = (kind: 'alert_rule' | 'recipe', row: Record<string, unknown>) => api.post<Record<string, unknown>>('/settings/automation-flows/core/convert', { body: { kind, row } });
export const testAutomationFlowWithRecord = (id: string, record_id: string | null) => api.post<{ matched: boolean; actions_that_would_run: unknown[] }>(`/settings/automation-flows/${id}/test-with-record`, { body: { record_id, subject: {} } });
export const getAutomationChainPacks = () => api.get<{ packs: AutomationChainPack[] }>('/settings/automation-flows/core/chain-packs');
export const previewAutomationChainPack = (body: ChainPackParams) => api.post<{ pack_id: string; readiness: { ready: boolean; missing: { kind: string; key: string }[] }; flows: Record<string, unknown>[] }>('/settings/automation-flows/core/chain-packs/preview', { body });
export const setAutomationChainPackActive = (body: ChainPackParams, active: boolean) => api.post(`/settings/automation-flows/core/chain-packs/${active ? 'activation' : 'deactivation'}`, { body });
type RecordAutomations = import('./schema').components['schemas']['RecordAutomations'];
/** 99982: the Automations tab of a record (fired + watching); any reader of the record, not admin-only. */
export const useRecordAutomations = (recordId: string | null, enabled: boolean) => useQuery({
  queryKey: ['recordAutomations', recordId],
  queryFn: () => api.get<RecordAutomations>(`/register-records/${recordId}/automations`),
  enabled: enabled && !!recordId,
});
type AutomationEventReplay = import('./schema').components['schemas']['AutomationEventReplay'];
export const useReplayAutomationEvent = () => {
  const qc = useQueryClient();
  return useMutation<AutomationEventReplay, ApiError, { seq: number; reason: string }>({
    mutationFn: ({ seq, reason }) => api.post(`/settings/automation-flows/event-bus/${seq}/replay`, { body: { reason } }),
    onSettled: () => refresh(qc, 'automationFlows'),
  });
};
export const useCreateAutomationFlow = () => {
  const qc = useQueryClient();
  return useMutation<AutomationFlowSaved, ApiError, AutomationFlowInput & { reason: string }>({
    mutationFn: (body) => api.post('/settings/automation-flows', { body }),
    onSettled: () => refresh(qc, 'automationFlows'),
  });
};
type OrchestrationSettings = import('./schema').components['schemas']['OrchestrationSettings'];
export const useSetOrchestrationSettings = () => {
  const qc = useQueryClient();
  return useMutation<OrchestrationSettings, ApiError, Omit<OrchestrationSettings, 'version'> & { reason: string; activation_level?: 'off' | 'notify_only' | 'assist' | 'full' }>({
    mutationFn: (body) => api.put('/settings/automation-flows/orchestration-settings', { body }),
    onSettled: () => refresh(qc, 'automationFlows'),
  });
};
export type GovernanceSettings = import('./schema').components['schemas']['GovernanceAutomationSettings'];
export type GovernancePreview = import('./schema').components['schemas']['GovernanceAutomationPreview'];
export const getGovernancePreview = () => api.get<GovernancePreview>('/settings/automation-flows/governance-preview');
export const useSetGovernanceSettings = () => {
  const qc = useQueryClient();
  return useMutation<GovernanceSettings, ApiError, Omit<GovernanceSettings, 'version' | 'recent_runs' | 'doors'> & { reason: string }>({
    mutationFn: (body) => api.put('/settings/automation-flows/governance-settings', { body }),
    onSettled: () => refresh(qc, 'automationFlows'),
  });
};
export const useUpdateAutomationFlow = () => {
  const qc = useQueryClient();
  return useMutation<AutomationFlowSaved, ApiError, { id: string; version: number; body: AutomationFlowInput & { reason: string } }>({
    mutationFn: ({ id, version, body }) => api.put(`/settings/automation-flows/${id}`, { version, body }),
    onSettled: () => refresh(qc, 'automationFlows'),
  });
};

// ---------------------------------------------------------------- link triggers (0.15.488, migration 0629): proposals only
type LinkTriggersData = import('./schema').components['schemas']['LinkTriggersResponse'];
type LinkTriggerInput = import('./schema').components['schemas']['LinkTriggerInput'];
export type LinkTriggerPreview = import('./schema').components['schemas']['LinkTriggerPreview'];
type LinkProposal = import('./schema').components['schemas']['LinkProposal'];
export const useLinkTriggers = () => useQuery({ queryKey: ['linkTriggers'], queryFn: () => api.get<LinkTriggersData>('/settings/link-triggers') });
export const useSaveLinkTrigger = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, { id: string | null; body: LinkTriggerInput }>({
    mutationFn: ({ id, body }) => (id ? api.put(`/settings/link-triggers/${id}`, { body }) : api.post('/settings/link-triggers', { body })),
    onSettled: () => refresh(qc, 'linkTriggers'),
  });
};
export const usePreviewLinkTrigger = () => useMutation<LinkTriggerPreview, ApiError, string>({ mutationFn: (id) => api.post(`/settings/link-triggers/${id}/preview`, { body: {} }) });
export const useLinkProposals = (status: 'open' | 'applied' | 'dismissed' | 'all' = 'open') =>
  useQuery({ queryKey: ['linkProposals', status], queryFn: async () => (await api.get<{ items: LinkProposal[] }>('/me/link-proposals', { query: { status } })).items });
export const useLinkProposalOps = () => {
  const qc = useQueryClient();
  const settle = () => { refresh(qc, 'linkProposals', 'linkTriggers'); };
  return {
    apply: useMutation<{ id: string; status: string; new_record: string }, ApiError, string>({ mutationFn: (id) => api.post(`/link-proposals/${id}/apply`, { body: {} }), onSettled: settle }),
    dismiss: useMutation<{ id: string; status: string }, ApiError, string>({ mutationFn: (id) => api.post(`/link-proposals/${id}/dismiss`, { body: {} }), onSettled: settle }),
  };
};

/** 0.15.367 (migration 0524): whether the typed dashboard targets may override the derived ones (off by default). */
export const useDashboardTargetPolicy = () => useQuery({ queryKey: ['dash-target-policy'], queryFn: () => api.get<DashboardTargetPolicy>('/settings/dashboard-target-policy') });
export const useSetDashboardTargetPolicy = () => {
  const qc = useQueryClient();
  return useMutation<DashboardTargetPolicy, ApiError, { version: number; manual_override: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/dashboard-target-policy', { version, body }),
    onSettled: () => refresh(qc, 'dash-target-policy', 'dashboard'),
  });
};
/** 0.15.345 (migration 0432): how a record that is in an upload file twice is treated (imports.duplicate_rows). Read by everyone; changed by a System Admin or an all-regions delegate of settings, with a reason. */
export const useDuplicateRowsSettings = () => useQuery({ queryKey: ['duplicate-rows-settings'], queryFn: () => api.get<DuplicateRowsSettings>('/settings/duplicate-rows') });
export const useSetDuplicateRowsSettings = () => {
  const qc = useQueryClient();
  return useMutation<DuplicateRowsSettings, ApiError, { version: number; default: 'first' | 'last'; registers: Record<string, 'first' | 'last'>; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/duplicate-rows', { version, body }), onSettled: () => refresh(qc, 'duplicate-rows-settings'),
  });
};

/** Personal API tokens (migration 0890, setting security.api_tokens): read-only tokens on chosen scopes with an end date. The setting is System Admin only; making and ending a token asks a reason and a fresh step-up. */
export const useApiTokenSetting = () => useQuery({ queryKey: ['api-token-setting'], retry: false, queryFn: () => api.get<ApiTokenSetting>('/settings/api-tokens') });
export const useSetApiTokenSetting = () => {
  const qc = useQueryClient();
  return useMutation<ApiTokenSetting, ApiError, { version: number; enabled: boolean; max_days: number; max_per_user: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/api-tokens', { version, body }), onSettled: () => { void refresh(qc, 'api-token-setting'); void refresh(qc, 'api-tokens'); },
  });
};
export const useApiTokens = (all = false) => useQuery({ queryKey: ['api-tokens', all], queryFn: () => api.get<{ enabled: boolean; max_days: number; scopes: string[]; items: ApiToken[] }>(`/me/api-tokens${all ? '?all=1' : ''}`) });
export const useCreateApiToken = () => {
  const qc = useQueryClient();
  return useMutation<{ token: ApiToken; secret: string }, ApiError, { name: string; scopes: string[]; days: number; reason: string }>({
    mutationFn: (body) => api.post('/me/api-tokens', { body }), onSettled: () => refresh(qc, 'api-tokens'),
  });
};
export const useRevokeApiToken = () => {
  const qc = useQueryClient();
  return useMutation<ApiToken, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/me/api-tokens/${id}/revoke`, { body: { reason } }), onSettled: () => refresh(qc, 'api-tokens'),
  });
};
/** External integrations (migrations 4296, 9619, 9625): settings list + save, off by default. The secret is never returned, only whether one is stored. */
export type ExtIntegrationSetting = { kind: string; enabled: boolean; config: Record<string, unknown>; has_secret: boolean; version: number; updated_at: string | null };
type ExtIntegrationMessage = { id: string; direction: string; channel: string; entity_type: string | null; local_id: string | null; external_id: string | null; event_type: string; title: string; text: string; status: string; note: string | null; created_at: string; processed_at: string | null };
export const useExternalIntegrations = () => useQuery({ queryKey: ['external-integrations'], retry: false, queryFn: () => api.get<{ items: ExtIntegrationSetting[] }>('/settings/integrations/external') });
export const useSaveExternalIntegration = () => {
  const qc = useQueryClient();
  return useMutation<ExtIntegrationSetting, ApiError, { kind: string; enabled: boolean; config: Record<string, unknown>; secret?: string; clear_secret?: boolean; reason: string }>({
    mutationFn: ({ kind, ...body }) => api.put(`/settings/integrations/external/${kind}`, { body }),
    onSettled: () => refresh(qc, 'external-integrations'),
  });
};
type ExtIntegrationDeleted = { kind: string; deleted: boolean; enabled: boolean; config: Record<string, unknown>; has_secret: boolean; adapters_cleared: number };
export const useDeleteExternalIntegration = () => {
  const qc = useQueryClient();
  return useMutation<ExtIntegrationDeleted, ApiError, { kind: string; reason: string }>({
    mutationFn: ({ kind, reason }) => api.del(`/settings/integrations/external/${kind}`, { body: { reason } }),
    onSettled: () => refresh(qc, 'external-integrations', 'esign-adapters'),
  });
};

/** Teams Graph (99986): connection test, dispatch, meeting link create/update/cancel/sync. */
type TeamsMeetingLink = { exists?: boolean; id?: string; meeting_id: string; status?: string; join_url?: string | null; recording_url?: string | null; transcript_url?: string | null; transcript_text?: string | null; attendance?: { email: string | null; role: string | null; total_seconds: number | null }[]; error?: string | null; synced_at?: string | null };
type TeamsConnectionTest = { ok: boolean; checks: { name: string; ok: boolean; detail: string }[]; missing: string[] };
export const useTeamsTestConnection = () => useMutation<TeamsConnectionTest, ApiError, { reason: string }>({
  mutationFn: (body) => api.post('/settings/integrations/external/teams/test-connection', { body }),
});
export const useTeamsDispatch = () => {
  const qc = useQueryClient();
  return useMutation<{ messages_sent: number; messages_failed: number; meetings_created: number }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/teams/dispatch', { body }),
    onSettled: () => refresh(qc, 'teams-messages'),
  });
};
export const useTeamsMeetingLink = (meetingId: string, enabled = true) => useQuery({
  queryKey: ['teams-meeting-link', meetingId], enabled, retry: false,
  queryFn: () => api.get<TeamsMeetingLink>(`/settings/integrations/external/teams/meetings/${meetingId}`),
});
export const useTeamsMeetingAction = (meetingId: string) => {
  const qc = useQueryClient();
  return useMutation<TeamsMeetingLink, ApiError, { action: 'create' | 'update' | 'cancel' | 'sync'; reason: string }>({
    mutationFn: ({ action, reason }) => api.post(`/settings/integrations/external/teams/meetings/${meetingId}/${action}`, { body: { reason } }),
    onSettled: () => { void refresh(qc, 'teams-meeting-link'); void refresh(qc, 'meeting'); void refresh(qc, 'meetings'); },
  });
};
/** ERP item mirror (migration 12316): status with the applied direction/conflict/push, connection test, manual run. */
type ErpFieldMapping = { items_path: string | null; item_code: string | null; name: string | null; unit: string | null; quantity_on_hand: string | null; erp_updated_at: string | null };
type ErpSyncStatus = { provider: string; provider_pack: string; company_field: string; enabled: boolean; direction: string; conflict_policy: string; push_path: string; read_path: string; read_method: string; read_limit_param: string; auth_type: string; auth_header: string; field_mapping: ErpFieldMapping; connected: boolean; protocol?: string; sync_mode?: string; native?: Record<string, string | null>; health?: { state: string; last_sync_at: string | null; last_success_at: string | null; last_error: string | null; consecutive_failures: number }; last_sync_at?: string | null; last_success_at?: string | null; last_error?: string | null; mirror: { count: number; last_synced_at: string | null } };
type ErpSyncTest = { ok: boolean; protocol?: string; sync_mode?: string; probe?: { ok: boolean; status: string; http_status: number | null; detail: string; protocol: string } | null; checks?: { name: string; ok: boolean; detail: string }[]; provider: string; provider_pack: string; company_field: string; company_mismatch: boolean; preview: { previewed: number; duplicates: number; conflicts: number; items: { item_code: string; status: string }[] } | null; items: number; sample: { item_code: string; name: string; unit: string | null; quantity_on_hand: number | null; erp_updated_at: string } | null; direction: string; conflict_policy: string; push_path: string; read_path: string; read_method: string; auth_type: string; field_mapping: ErpFieldMapping | null };
type ErpSyncRun = { provider: string; protocol?: string; push_errors?: string[]; direction: string; fetched: number; stored: number; skipped: number; conflicts: number; pushed: number; push_status: string };
export const useErpSyncStatus = () => useQuery({ queryKey: ['erp-sync-status'], retry: false, queryFn: () => api.get<ErpSyncStatus>('/integrations/erp/status') });
export const useErpSyncTest = () => useMutation<ErpSyncTest, ApiError, void>({
  mutationFn: () => api.post('/integrations/erp/test', { body: {} }),
});
export const useErpSyncRun = () => {
  const qc = useQueryClient();
  return useMutation<ErpSyncRun, ApiError, { reason: string; confirm: true }>({
    mutationFn: (body) => api.post('/integrations/erp/run', { body }),
    onSettled: () => refresh(qc, 'erp-sync-status'),
  });
};
export const useDeleteErpConnection = () => {
  const qc = useQueryClient();
  return useMutation<{ kind: string; deleted: boolean }, ApiError, { reason: string }>({
    mutationFn: (body) => api.del('/integrations/erp/connection', { body }),
    onSettled: () => { refresh(qc, 'erp-sync-status'); refresh(qc, 'external-integrations'); },
  });
};

/** Team chat (migration 9619): message log + post a notification now. */
export const useGoogleMeetTest = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) =>
      api.post<{ ok: boolean; missing: string[]; enabled: boolean }>('/settings/integrations/external/google-meet/test-connection', { body }),
    onSettled: () => refresh(qc, 'external-integrations'),
  });
};
export const useTeamsMessages = () => useQuery({ queryKey: ['teams-messages'], queryFn: () => api.get<{ items: ExtIntegrationMessage[] }>('/settings/integrations/external/teams/messages') });
export const useTeamsNotify = () => {
  const qc = useQueryClient();
  return useMutation<ExtIntegrationMessage, ApiError, { event_type: string; entity_type?: string; local_id?: string; title: string; text?: string; reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/teams/notify', { body }),
    onSettled: () => refresh(qc, 'teams-messages'),
  });
};



/** Jira tracker sync (FT-42, migration 9625): generic sync links plus the scheduled/manual run-now and the run history. */
type SyncLink = { id: string; system: string; entity_type: string; local_id: string; external_id: string; external_key: string | null; direction: string; status: string; local_version: string | null; external_version: string | null; last_synced_at: string | null; last_error: string | null; updated_at: string };
type JiraSyncRun = { id: string; trigger: string; direction: string; status: string; counts: Record<string, number>; note: string | null; started_at: string; finished_at: string | null };
export const useJiraLinks = () => useQuery({ queryKey: ['jira-links'], queryFn: () => api.get<{ items: SyncLink[]; events: unknown[] }>('/settings/integrations/external/jira/sync/links') });
export const useSaveJiraLink = () => {
  const qc = useQueryClient();
  return useMutation<SyncLink, ApiError, { entity_type: string; local_id: string; external_id: string; external_key?: string; direction?: string; local_version?: string; external_version?: string; payload?: Record<string, unknown>; reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/jira/sync/links', { body }),
    onSettled: () => refresh(qc, 'jira-links'),
  });
};
export const usePushJiraLink = () => {
  const qc = useQueryClient();
  return useMutation<{ event_id: string; status: string; note: string }, ApiError, { id: string; payload?: Record<string, unknown>; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/settings/integrations/external/jira/sync/links/${id}/push`, { body }),
    onSettled: () => refresh(qc, 'jira-links'),
  });
};
export const useJiraSyncRuns = () => useQuery({ queryKey: ['jira-sync-runs'], queryFn: () => api.get<{ due: boolean; interval_minutes: number | null; direction: string | null; conflict_policy: string | null; last_run: JiraSyncRun | null; runs: JiraSyncRun[] }>('/settings/integrations/external/jira/sync-runs') });
type JiraTestResult = { ok: boolean; project_key: string; project_name?: string; status?: number; error?: string; tested_at: string; activation_proof_expires_at?: string };
export const useJiraTestConnection = () => useMutation<JiraTestResult, ApiError, { config?: Record<string, unknown>; secret?: string; reason: string }>({
  mutationFn: (body) => api.post('/settings/integrations/external/jira/test-connection', { body }),
});
export const useDeleteJiraConnection = () => {
  const qc = useQueryClient();
  return useMutation<ExtIntegrationSetting & { deleted: boolean }, ApiError, { reason: string }>({
    mutationFn: ({ reason }) => api.del('/settings/integrations/external/jira/connection', { query: { reason } }),
    onSettled: () => refresh(qc, 'external-integrations'),
  });
};
type JiraImportTemplate = { template: string; version: number; system: string; project_key: string | null; fields: { name: string; required: boolean; type: string }[]; example_row: Record<string, unknown>; rows: Record<string, unknown>[] };
export const useJiraImportTemplate = () => useMutation<JiraImportTemplate, ApiError, void>({
  mutationFn: () => api.get('/settings/integrations/external/jira/import-template'),
});
export type JiraImportResult = { template: string; version: number; project_key: string; mode: string; status: string; imported: number; previewed: number; duplicates: number; conflicts: number; rejected: number; items: { row: number; status: string; id?: string | null; external_id: string }[]; errors: { row: number; status: string; error: string }[] };
export const useImportJiraLinks = () => {
  const qc = useQueryClient();
  return useMutation<JiraImportResult, ApiError, { template: string; version: number; project_key: string; mode?: 'preview' | 'apply'; confirm?: boolean; rows: unknown[]; reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/jira/imports', { body }),
    onSettled: () => refresh(qc, 'jira-links'),
  });
};
export const useJiraWebhookRegistrations = () => useQuery({ queryKey: ['jira-webhook-registrations'], queryFn: () => api.get<{ items: unknown[]; total: number | null }>('/settings/integrations/external/jira/webhook-registrations') });
export const useCreateJiraWebhookRegistration = () => {
  const qc = useQueryClient();
  return useMutation<{ registered: boolean; url: string; events: string[] }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/jira/webhook-registrations', { body }),
    onSettled: () => refresh(qc, 'jira-webhook-registrations'),
  });
};
export const useDeleteJiraWebhookRegistration = () => {
  const qc = useQueryClient();
  return useMutation<{ deleted: boolean; id: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/settings/integrations/external/jira/webhook-registrations/${id}`, { query: { reason } }),
    onSettled: () => refresh(qc, 'jira-webhook-registrations'),
  });
};
export const useJiraSyncNow = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string; counts: Record<string, number> }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/jira/sync-runs', { body }),
    onSettled: () => { refresh(qc, 'jira-sync-runs'); refresh(qc, 'jira-links'); },
  });
};
/** SharePoint / OneDrive files (migration 99966): connection test, items, links, decision document. */
type M365Item = { id: string; name: string; is_folder: boolean; size: number | null; web_url: string | null; mime_type: string | null; modified_at: string | null; child_count: number | null };
type M365Link = { id: string; kind: string; item_id: string; name: string; web_url: string | null; entity_type: string; local_id: string; relation: string; created_at: string };
export const useM365Status = (kind: string) => useQuery({ queryKey: ['m365-status', kind], retry: false, queryFn: () => api.get<{ kind: string; enabled: boolean; last_test: { ok: boolean; tested_at: string } | null }>(`/settings/integrations/external/${kind}/files/status`) });
export const useM365Test = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ kind: string; ok: boolean; tested_at: string }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/test`, { body }),
    onSettled: () => refresh(qc, 'm365-status'),
  });
};
export const useM365Items = (kind: string, enabled: boolean) => useQuery({ queryKey: ['m365-items', kind], retry: false, enabled, queryFn: () => api.get<{ kind: string; path: string; items: M365Item[] }>(`/settings/integrations/external/${kind}/files/items`) });
export const useM365Links = (kind: string) => useQuery({ queryKey: ['m365-links', kind], retry: false, queryFn: () => api.get<{ items: M365Link[] }>(`/settings/integrations/external/${kind}/files/links`) });
export const useM365CreateFolder = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ item: M365Item }, ApiError, { name: string; reason: string }>({
    mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/folders`, { body }),
    onSettled: () => refresh(qc, 'm365-items'),
  });
};
export const useM365Upload = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ item: M365Item }, ApiError, { name: string; content_base64: string; content_type?: string; reason: string }>({
    mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/upload`, { body }),
    onSettled: () => { refresh(qc, 'm365-items'); refresh(qc, 'm365-links'); },
  });
};
export const useM365ShareLink = (kind: string) => useMutation<{ link: { webUrl?: string; type?: string; scope?: string } }, ApiError, { item_id: string; reason: string }>({
  mutationFn: ({ item_id, reason }) => api.post(`/settings/integrations/external/${kind}/files/items/${encodeURIComponent(item_id)}/share-link`, { body: { reason } }),
});
export const useM365LinkDecision = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ item: M365Item; link: M365Link }, ApiError, { decision_id: string; reason: string }>({
    mutationFn: ({ decision_id, reason }) => api.post(`/settings/integrations/external/${kind}/files/decisions/${decision_id}/link-document`, { body: { reason } }),
    onSettled: () => refresh(qc, 'm365-links'),
  });
};
export const useM365Download = (kind: string) => useMutation<{ download_url: string }, ApiError, { item_id: string }>({
  mutationFn: ({ item_id }) => api.get(`/settings/integrations/external/${kind}/files/items/${encodeURIComponent(item_id)}/download`),
});
export const useM365Copy = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ status: string }, ApiError, { item_id: string; reason: string }>({
    mutationFn: ({ item_id, reason }) => api.post(`/settings/integrations/external/${kind}/files/items/${encodeURIComponent(item_id)}/copy`, { body: { reason } }),
    onSettled: () => refresh(qc, 'm365-items'),
  });
};
export const useM365DeleteItem = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ deleted: boolean }, ApiError, { item_id: string; reason: string }>({
    mutationFn: ({ item_id, reason }) => api.del(`/settings/integrations/external/${kind}/files/items/${encodeURIComponent(item_id)}`, { body: { reason } }),
    onSettled: () => refresh(qc, 'm365-items'),
  });
};
export const useM365Permissions = (kind: string) => useMutation<{ items: unknown[] }, ApiError, { item_id: string }>({
  mutationFn: ({ item_id }) => api.get(`/settings/integrations/external/${kind}/files/items/${encodeURIComponent(item_id)}/permissions`),
});
export const useM365Invite = (kind: string) => useMutation<{ items: unknown[] }, ApiError, { item_id: string; email: string; reason: string }>({
  mutationFn: ({ item_id, email, reason }) => api.post(`/settings/integrations/external/${kind}/files/items/${encodeURIComponent(item_id)}/invite`, { body: { recipients: [email], roles: ['read'], reason } }),
});
export const useM365OAuthStart = (kind: string) => useMutation<{ authorize_url: string }, ApiError, { reason: string }>({
  mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/oauth/start`, { body }),
});
export const useM365OAuthCallback = (kind: string) => useMutation<{ connected: boolean }, ApiError, { code: string; state: string; reason: string }>({
  mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/oauth/callback`, { body }),
});
type M365Library = { id: string; name: string; drive_type: string | null; web_url: string | null; quota_total: number | null; quota_used: number | null; selected: boolean };
export const useM365Libraries = (kind: string, enabled: boolean) => useQuery({ queryKey: ['m365-libraries', kind], retry: false, enabled, queryFn: () => api.get<{ kind: string; selected_drive_id: string | null; items: M365Library[] }>(`/settings/integrations/external/${kind}/files/libraries`) });
export const useM365DefaultFolders = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ path: string; item: M365Item; created: string[]; subfolders: { path: string; created: boolean }[] }, ApiError, { entity_type: string; local_id: string; name?: string; register?: string; reason: string }>({
    mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/default-folders`, { body }),
    onSettled: () => { refresh(qc, 'm365-items'); refresh(qc, 'm365-links'); },
  });
};
export const useM365Synchronization = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ scanned: number; applied: number; failed: number; counts: Record<string, number>; conflicts: unknown[]; missing: string[] }, ApiError, { dry_run: boolean; reason: string }>({
    mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/synchronization`, { body }),
    onSettled: () => { refresh(qc, 'm365-items'); refresh(qc, 'm365-links'); },
  });
};
export const useM365Roundtrip = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ ok: boolean; size: number; sha256: string; downloaded_bytes: number; deleted: boolean }, ApiError, { keep_file: boolean; reason: string }>({
    mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/roundtrip`, { body }),
    onSettled: () => refresh(qc, 'm365-items'),
  });
};
export const useM365ProcessQueue = (kind: string) => {
  const qc = useQueryClient();
  return useMutation<{ queued: number; done: number; failed: number }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post(`/settings/integrations/external/${kind}/files/decisions/queue/process`, { body }),
    onSettled: () => refresh(qc, 'm365-links'),
  });
};

/** Zoom (migration 9987): test, OAuth connect, meetings, invites, recordings/transcripts, queue. */
type ZoomMeeting = { id: string; connect_meeting_id: string | null; entity_type: string | null; local_id: string | null; zoom_meeting_id: string | null; topic: string; starts_at: string | null; join_url: string | null; status: string; note: string | null; invites: { id: string; email: string; name: string; role: string; status: string; join_url: string | null }[]; artifacts: { id: string; kind: string; file_type: string | null; status: string; has_transcript: boolean; transcript_text: string | null }[]; attendance: { id: string; email: string | null; name: string | null; join_time: string | null; leave_time: string | null; duration_seconds: number | null; source: string }[]; created_at: string };
export const useZoomMeetings = () => useQuery({ queryKey: ['zoom-meetings'], queryFn: () => api.get<{ items: ZoomMeeting[]; queue: unknown[]; events: unknown[] }>('/settings/integrations/external/zoom/meetings') });
export const useZoomTest = () => useMutation<{ ok: boolean; enabled: boolean; email: string | null; account_id: string | null; checks?: { name: string; ok: boolean; detail: string }[]; expiry?: string; webhook_url_path?: string }, ApiError, { reason: string }>({
  mutationFn: (body) => api.post('/settings/integrations/external/zoom/test', { body }),
});
export const useZoomOauthStart = () => useMutation<{ authorize_url: string }, ApiError, { redirect_uri: string; reason: string }>({
  mutationFn: (body) => api.post('/settings/integrations/external/zoom/oauth/start', { body }),
});
export const useZoomCreateMeeting = () => {
  const qc = useQueryClient();
  return useMutation<ZoomMeeting, ApiError, { topic: string; agenda?: string; starts_at: string; duration_minutes: number; connect_meeting_id?: string; invites: { email: string; name: string; role: string }[]; reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/zoom/meetings', { body }),
    onSettled: () => refresh(qc, 'zoom-meetings'),
  });
};
export const useZoomMeetingAction = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; action: 'cancel' | 'sync-artifacts' | 'sync-attendance'; reason: string }>({
    mutationFn: ({ id, action, reason }) => api.post(`/settings/integrations/external/zoom/meetings/${id}/${action}`, { body: { reason } }),
    onSettled: () => refresh(qc, 'zoom-meetings'),
  });
};
export const useZoomProcessQueue = () => {
  const qc = useQueryClient();
  return useMutation<{ ok: boolean; processed: number; failed: number; total: number }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/zoom/queue/process', { body }),
    onSettled: () => refresh(qc, 'zoom-meetings'),
  });
};

/** Channel chat (migration 99959): message log, notify, connection test, channels, OAuth, dispatch. */
type SlackTestResult = { ok: boolean; mode: string; enabled: boolean; channel: string | null; channel_found?: boolean; workspace_name?: string | null; detail?: string };
type SlackChannel = { id: string; name: string; is_private: boolean; is_member: boolean; num_members: number | null };
/** Connector activation (99979): Teams subscriptions, Meet OAuth connect + import/sync. */
export const useTeamsSubscriptions = () => useMutation<{ ok: boolean; subscriptions: { event: string; ok: boolean; detail?: string }[] }, ApiError, { reason: string }>({
  mutationFn: (body) => api.post('/settings/integrations/external/teams/subscriptions', { body }),
});
export const useGoogleMeetOauthStart = () => useMutation<{ authorize_url: string }, ApiError, { redirect_uri: string; reason: string }>({
  mutationFn: (body) => api.post('/settings/integrations/external/google-meet/oauth/start', { body }),
});
type GoogleMeetImported = { id: string; google_event_id: string; join_url: string | null; summary: string | null; starts_at: string | null; attendance: { email: string | null; response_status: string }[]; synced_at: string };
export const useGoogleMeetSync = () => {
  const qc = useQueryClient();
  return useMutation<{ ok: boolean; imported: number; scanned: number; items: GoogleMeetImported[] }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/google-meet/sync', { body }),
    onSettled: () => refresh(qc, 'google-meet-imported'),
  });
};
export const useGoogleMeetImported = () => useQuery({ queryKey: ['google-meet-imported'], retry: false,
  queryFn: () => api.get<{ items: GoogleMeetImported[] }>('/settings/integrations/external/google-meet/imported') });

/** Channel chat (migration 9986): message log + post a notification now. */
export const useSlackMessages = () => useQuery({ queryKey: ['slack-messages'], queryFn: () => api.get<{ items: ExtIntegrationMessage[] }>('/settings/integrations/external/slack/messages') });
export const useSlackNotify = () => {
  const qc = useQueryClient();
  return useMutation<ExtIntegrationMessage, ApiError, { event_type: string; entity_type?: string; local_id?: string; title: string; text?: string; channel?: string; thread_ts?: string; reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/slack/notify', { body }),
    onSettled: () => refresh(qc, 'slack-messages'),
  });
};
export const useSlackTest = () => {
  const qc = useQueryClient();
  return useMutation<SlackTestResult, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/slack/test-message', { body }),
    onSettled: () => refresh(qc, 'slack-messages'),
  });
};
interface SlackConnectionTest { ok: boolean; mode: string; enabled: boolean; message_id: string | null; team: string | null; checks: { name: string; ok: boolean; detail: string }[] }
export const useSlackTestConnection = () => {
  const qc = useQueryClient();
  return useMutation<SlackConnectionTest, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/slack/test-connection', { body }),
    onSettled: () => refresh(qc, 'slack-messages'),
  });
};
export const useSlackChannels = () => {
  const qc = useQueryClient();
  return useMutation<{ items: SlackChannel[] }, ApiError, void>({
    mutationFn: () => api.get('/settings/integrations/external/slack/channels'),
    onSettled: () => refresh(qc, 'slack-messages'),
  });
};
export const useSlackOauthStart = () => useMutation<{ authorize_url: string; expires_at: string }, ApiError, { reason: string }>({
  mutationFn: (body) => api.post('/settings/integrations/external/slack/oauth/authorization', { body }),
});
export const useSlackDispatch = () => {
  const qc = useQueryClient();
  return useMutation<{ messages_sent: number; messages_failed: number; queued: number }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/external/slack/deliveries', { body }),
    onSettled: () => refresh(qc, 'slack-messages'),
  });
};

/** Native Slack app workspaces (FT-18): sealed tokens entered from the screen, never returned. */
export interface SlackWorkspace {
  id: string; team_id: string; team_name: string; default_register_key: string;
  title_column: string | null; body_column: string | null; enabled: boolean;
  has_bot_token: boolean; has_signing_secret: boolean; token_verified_at: string | null; token_hint: string;
}
interface SlackWorkspaceInput {
  team_id: string; team_name?: string; bot_token?: string; signing_secret?: string;
  default_register_key?: string; title_column?: string | null; body_column?: string | null;
  enabled?: boolean; reason: string;
}
export const useSlackWorkspaces = () => useQuery({
  queryKey: ['slack-workspaces'],
  queryFn: () => api.get<{ items: SlackWorkspace[] }>('/settings/integrations/slack'),
});
export const useSaveSlackWorkspace = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id?: string; body: SlackWorkspaceInput }>({
    mutationFn: ({ id, body }) => (id
      ? api.put(`/settings/integrations/slack/${id}`, { body })
      : api.post('/settings/integrations/slack', { body })),
    onSettled: () => refresh(qc, 'slack-workspaces'),
  });
};
export const useSlackWorkspaceAction = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; action: 'verification' | 'removal' | 'revocation'; reason?: string }>({
    mutationFn: ({ id, action, reason }) => api.post(`/settings/integrations/slack/${id}/${action}`, { body: reason ? { reason } : {} }),
    onSettled: () => refresh(qc, 'slack-workspaces'),
  });
};
export const useSlackWorkspaceRotate = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; bot_token?: string; signing_secret?: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/settings/integrations/slack/${id}/rotation`, { body }),
    onSettled: () => refresh(qc, 'slack-workspaces'),
  });
};
export const useSlackWorkspaceLinkUser = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; slack_user_id: string; user_id: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/settings/integrations/slack/${id}/link-user`, { body }),
    onSettled: () => refresh(qc, 'slack-workspaces'),
  });
};
export const useSlackWorkspacePost = () => useMutation<unknown, ApiError, { teamId: string; channel: string; text: string }>({
  mutationFn: ({ teamId, ...body }) => api.post(`/settings/integrations/slack/${teamId}/post`, { body }),
});

/** 0.15.901 (N-064; migration 0901): inbound mail staged as review drafts (setting mail.email_in). */
export const useEmailInSettings = () => useQuery({ queryKey: ['email-in-settings'], queryFn: () => api.get<EmailInSettings>('/settings/email-in-settings') });
export const useSetEmailInSettings = () => {
  const qc = useQueryClient();
  return useMutation<EmailInSettings, ApiError, { version: number; enabled: boolean; token: string | null; allowlist: string[]; require_auth_results: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/email-in-settings', { version, body }), onSettled: () => refresh(qc, 'email-in-settings'),
  });
};
export const useEmailInDrafts = (status: string | null) => useQuery({
  queryKey: ['email-in-drafts', status],
  queryFn: () => api.get<EmailInDrafts>('/settings/email-in-drafts', { query: { status: status ?? undefined } }),
});
export const useReviewEmailInDraft = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, { id: string; action: 'converted' | 'discarded'; note: string; record_id?: string | null }>({
    mutationFn: ({ id, ...body }) => api.post(`/settings/email-in-drafts/${id}/review`, { body }), onSettled: () => refresh(qc, 'email-in-drafts'),
  });
};

/** The BI feed (migration 1701, spec docs/spec/bi-feed.md): the switch, the owner accounts and the row cap; System Admin only, a reason and a fresh step-up to change. */
interface BiFeedOwner { id: string; display_name: string; employee_id: string | null }
interface BiFeedSettingView { enabled: boolean; row_cap: number; daily_calls: number; owner_ids: string[]; owners: BiFeedOwner[]; updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean }
interface BiDatasetInfo { key: string; group: string; title_en: string; title_ar: string }
export const useBiFeedSetting = () => useQuery({ queryKey: ['bi-feed-setting'], retry: false, queryFn: () => api.get<BiFeedSettingView>('/settings/bi-feed') });
export const useSetBiFeedSetting = () => {
  const qc = useQueryClient();
  return useMutation<BiFeedSettingView, ApiError, { version: number; enabled: boolean; row_cap: number; daily_calls: number; owner_ids: string[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/bi-feed', { version, body }), onSettled: () => { void refresh(qc, 'bi-feed-setting'); void refresh(qc, 'bi-datasets'); },
  });
};
/** ERP-SET-Odata-001 (migration 9789): the per-dataset OData allowlist of the feed (empty = every dataset off). System Admin only, a reason and a fresh step-up to change. */
interface BiOdataSettingView { datasets: string[]; updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean }
export const useBiOdataSetting = () => useQuery({ queryKey: ['bi-odata-setting'], retry: false, queryFn: () => api.get<BiOdataSettingView>('/settings/bi-odata') });
export const useSetBiOdataSetting = () => {
  const qc = useQueryClient();
  return useMutation<BiOdataSettingView, ApiError, { version: number; datasets: string[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/bi-odata', { version, body }), onSettled: () => { void refresh(qc, 'bi-odata-setting'); },
  });
};
/** The datasets the feed exposes. The database gate refuses anyone but a named owner while the feed is on, so the page treats an error as information. */
export const useBiDatasets = (on: boolean) => useQuery({ queryKey: ['bi-datasets'], retry: false, enabled: on, queryFn: () => api.get<{ datasets: BiDatasetInfo[]; row_cap: number }>('/bi/datasets') });
/** The masking list (migration 1843, spec docs/spec/field-masking.md): fields omitted from the AI context and/or the BI feed; System Admin only, a reason and a fresh step-up to change. */
export interface MaskedFieldItem { field: string; scope: 'ai' | 'feed' | 'both'; note_en: string; note_ar: string }
interface MaskedFieldsView { fields: MaskedFieldItem[]; updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean }
export const useMaskedFields = () => useQuery({ queryKey: ['masked-fields'], retry: false, queryFn: () => api.get<MaskedFieldsView>('/settings/masked-fields') });
export const useSetMaskedFields = () => {
  const qc = useQueryClient();
  return useMutation<MaskedFieldsView, ApiError, { version: number; fields: MaskedFieldItem[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/masked-fields', { version, body }), onSettled: () => { void refresh(qc, 'masked-fields'); },
  });
};
/** GET /settings/start-checklist (0.15.660): the standard set-up items of a new project, computed from live state. */
export interface StartChecklist { done: number; total: number; items: { key: string; done: boolean; count: number; link: string }[] }
export const useStartChecklist = () => useQuery({ queryKey: ['startChecklist'], retry: false, queryFn: () => api.get<StartChecklist>('/settings/start-checklist') });

/** 0.15.935 (DI-5): who may merge duplicate sites (imports.merge), and the log of the merges. */
type ImportsMerge = import('./schema').components['schemas']['ImportsMerge'];
type SiteMergeLog = import('./schema').components['schemas']['SiteMergeLog'];
export const useImportsMerge = () => useQuery({ queryKey: ['imports-merge'], queryFn: () => api.get<ImportsMerge>('/settings/imports/merge') });
export const useSetImportsMerge = () => {
  const qc = useQueryClient();
  return useMutation<ImportsMerge, ApiError, { version: number; templates_owner: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/imports/merge', { version, body }), onSettled: () => refresh(qc, 'imports-merge'),
  });
};
export const useSiteMergeLog = (enabled: boolean) => useQuery({ queryKey: ['site-merge-log'], retry: false, enabled, queryFn: () => api.get<SiteMergeLog>('/settings/site-merge/log') });
/** 0.15.849 (B-025): the days before a tentative holiday that the daily job reminds the System Admins. */
export const useCalendarReminderDays = () => useQuery({ queryKey: ['calendar-reminder-days'], queryFn: () => api.get<{ reminder_days: number }>('/settings/calendar/reminder-days') });
export const useSetReminderDays = () => {
  const qc = useQueryClient();
  return useMutation<{ reminder_days: number }, ApiError, { reminder_days: number; reason: string }>({
    mutationFn: (body) => api.put('/settings/calendar/reminder-days', { body }),
    onSettled: () => refresh(qc, 'calendar-reminder-days'),
  });
}; 

// 0.15.1420 (FINAL-S5): approval limits per register, role, level and amount
type ApprovalLimitsDoc = import('./schema').components['schemas']['ApprovalLimits'];
export type ApprovalLimitRow = import('./schema').components['schemas']['ApprovalLimitRow'];
export const useApprovalLimits = () => useQuery({ queryKey: ['approval-limits'], retry: false, queryFn: () => api.get<ApprovalLimitsDoc>('/settings/approvals/limits') });
export const useSetApprovalLimits = () => {
  const qc = useQueryClient();
  return useMutation<ApprovalLimitsDoc, ApiError, { version: number; reason: string; rows: ApprovalLimitRow[] }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/approvals/limits', { version, body }), onSettled: () => refresh(qc, 'approval-limits'),
  });
};
/** 0.15.3822 (migration 3822): the warehouse lots option (setting warehouse.lots), off by default. Read by everyone, changed by a System Admin only. */
export const useWarehouseLots = () => useQuery({ queryKey: ['warehouse-lots'], queryFn: () => api.get<WarehouseLots>('/settings/warehouse-lots') });
export const useSetWarehouseLots = () => {
  const qc = useQueryClient();
  return useMutation<WarehouseLots, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/warehouse-lots', { version, body }), onSettled: () => refresh(qc, 'warehouse-lots', 'wh-lots', 'wh-stock'),
  });
};

/** 0.15.3150 (ENG-28): the switch of the shared calendar engine. The ETag of the read is the If-Match of the write. */
export const useCalendarEngine = () => useQuery({ queryKey: ['calendar-engine'], queryFn: () => api.get<CalendarEngine>('/settings/calendar/engine') });
export const useSetCalendarEngine = () => {
  const qc = useQueryClient();
  return useMutation<CalendarEngine, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/calendar/engine', { version, body }),
    onSettled: () => refresh(qc, 'calendar-engine'),
  });
};
export type { NotificationIntelligenceState };

/** PMI/PRINCE2 communications & engagement (12112): quadrant cadence over the centralized unit. Off by default. */
export interface PmiCommunicationsState {
  enabled: boolean; channels: string[];
  cadence_days: { manage_closely: number; keep_satisfied: number; keep_informed: number; monitor: number };
  ack_required_quadrants: string[]; escalation_sla_hours: number;
  quiet_hours_respected: boolean; fatigue_cap_per_day: number;
  connect_thread_enabled: boolean; ask_context_enabled: boolean; mobile_enabled: boolean;
  initiation?: { enabled: boolean; plan_required: boolean; min_stakeholders: number;
    require_stakeholder_owner: boolean; require_manage_closely_ack: boolean;
    ai_draft_enabled: boolean; notify_on_blocked: boolean };
  version: number; can_edit: boolean;
}
export const usePmiCommunications = () => useQuery({ queryKey: ['pmi-communications'], retry: false, queryFn: () => api.get<PmiCommunicationsState>('/settings/pmi-communications') });
export const useSetPmiCommunications = () => {
  const qc = useQueryClient();
  return useMutation<PmiCommunicationsState, ApiError, { version: number; reason: string } & Omit<PmiCommunicationsState, 'version' | 'can_edit'>>({
    mutationFn: ({ version, ...body }) => api.put('/settings/pmi-communications', { version, body }),
    onSettled: () => refresh(qc, 'pmi-communications'),
  });
};

/** E-signature provider auth + test-send (migration 12314): the test-send run and its hooks. */
type EsignTrustCheck = { service: string; ok: boolean; detail: string };
export type EsignTestRun = { id: string; provider: string; auth_mode: string; account_id: string | null; endpoint_host: string; ok: boolean; error: string | null; tested_by: string | null; created_at: string; enabled?: boolean; provider_check?: { ok: boolean | null; detail: string }; trust_checks?: EsignTrustCheck[]; activation_proof_expires_at?: string | null };
export const useEsignTests = () => useQuery({ queryKey: ['esign-tests'], queryFn: async () => {
  const items: EsignTestRun[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await api.get<{ items: EsignTestRun[]; total?: number }>(
      `/integrations/esign/tests?limit=1000&offset=${offset}`);
    items.push(...page.items);
    if (page.items.length < 1000 || (typeof page.total === 'number' && items.length >= page.total)) break;
  }
  return { items, total: items.length };
} });
/** E-sign envelope lifecycle (migration 12314): adapters, policies, verify, void/supersede. */
export type EsignAdapter = { id: string; scope_kind: string; scope_id: string; provider: string; enabled: boolean; config: Record<string, unknown>; has_secret: boolean; version: number; updated_at: string };
export const useEsignAdapters = () => useQuery({ queryKey: ['esign-adapters'], queryFn: () => api.get<{ items: EsignAdapter[] }>('/integrations/esign/adapters') });
export const useSaveEsignAdapter = () => {
  const qc = useQueryClient();
  return useMutation<EsignAdapter, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.put('/integrations/esign/adapters', { body }),
    onSettled: () => refresh(qc, 'esign-adapters'),
  });
};
export type EsignPolicy = { id: string; scope_kind: string; scope_id: string; enabled: boolean | null; requirement: string | null; assurance_level: number | null; routing_mode: string | null; quorum: number | null; expiry_days: number | null; reminder_interval_hours: number | null; max_reminders: number | null; void_requires_second: boolean | null; approval_level: string | null; auto_send: boolean | null; escalate_after_reminders: number | null; auto_supersede_on_expiry: boolean | null; auto_resend_max: number | null; version: number; updated_at: string };
export const useEsignPolicies = () => useQuery({ queryKey: ['esign-policies'], queryFn: () => api.get<{ items: EsignPolicy[]; defaults: Record<string, unknown> }>('/integrations/esign/policies') });
export const useSaveEsignPolicy = () => {
  const qc = useQueryClient();
  return useMutation<EsignPolicy, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.put('/integrations/esign/policies', { body }),
    onSettled: () => refresh(qc, 'esign-policies'),
  });
};
type EsignDeliveryRow = { id: string; envelope_id: string | null; provider: string; operation: string; attempt: number; status: string; http_status: number | null; error_class: string | null; next_retry_at: string | null; created_at: string };
export const useEsignDelivery = () => useQuery({ queryKey: ['esign-delivery'], queryFn: async () => {
  const items: EsignDeliveryRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await api.get<{ items: EsignDeliveryRow[]; total?: number }>(
      `/integrations/esign/delivery?limit=1000&offset=${offset}`);
    items.push(...page.items);
    if (page.items.length < 1000 || (typeof page.total === 'number' && items.length >= page.total)) break;
  }
  return { items, total: items.length };
} });
export const useEsignSync = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/integrations/esign/sync', { body }),
    onSettled: () => refresh(qc, 'esign-delivery'),
  });
};
export const useRequeueEsignDelivery = () => {
  const qc = useQueryClient();
  return useMutation<EsignDeliveryRow, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/integrations/esign/delivery/${id}/requeue`, { body: { reason } }),
    onSettled: () => refresh(qc, 'esign-delivery'),
  });
};
export const useEsignTestSend = () => {
  const qc = useQueryClient();
  return useMutation<EsignTestRun, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/integrations/esign/test-send', { body }),
    onSettled: () => refresh(qc, 'esign-tests'),
  });
};
