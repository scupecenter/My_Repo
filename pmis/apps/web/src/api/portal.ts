import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Contractors/vendors portal workspace (carrier 2, migration 12730). One
 * workspace in this app; the account's company binding routes to it. */

interface PortalMe {
  party_id: string;
  party_name: string;
  party_type: string;
  party_active: boolean;
  role: string;
  member_status: string;
  company_suspended: boolean;
  suspended_at: string | null;
  suspension_reason: string | null;
  portal_enabled: boolean;
}

interface PortalSettings {
  enabled: boolean;
  tasks_enabled: boolean;
  date_proposals_enabled: boolean;
  documents_enabled: boolean;
  related_enabled: boolean;
  offline_enabled: boolean;
  signed_links_enabled: boolean;
  notify_enabled: boolean;
  require_gps_for_photos: boolean;
  ipc_enabled: boolean;
  rfi_enabled: boolean;
  submittal_enabled: boolean;
  signed_link_ttl_minutes: number;
  max_tasks: number;
  version: number;
  can_edit: boolean;
}

export interface PortalTask {
  id: string;
  site_id: string;
  site_code: string;
  site_name: string;
  task_code: string;
  task_name_en: string;
  task_name_ar: string | null;
  state: string;
  baseline_date: string | null;
  planned_start: string | null;
  planned_date: string | null;
  actual_start: string | null;
  actual_date: string | null;
  due_date: string | null;
  version: number;
}

interface PortalProposal {
  id: string;
  task_id: string;
  actual_start: string | null;
  actual_date: string | null;
  forecast_start: string | null;
  forecast_date: string | null;
  note: string | null;
  status: string;
  decision_note: string | null;
  baseline_date: string | null;
  created_at: string;
}

interface PortalRelatedItem {
  group: string;
  register_key: string | null;
  record_type: string | null;
  id: string;
  title: string;
  state: string | null;
  kind: string;
  match_flags?: string[];
}

interface PortalDocumentFile {
  id: string;
  file_group_id: string;
  version: number;
  is_current: boolean;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  uploaded_at: string;
  capture_date: string | null;
  unknown_capture_date: boolean;
  scan_status: string;
  gps: { lat: number; lon: number; alt_m: number | null; taken_at: string | null; source: string } | null;
}

interface PortalDocumentSlot {
  id: string;
  doc_code: string;
  name_en: string;
  name_ar: string | null;
  kind: string;
  status: string;
  formats: string[];
  max_size_mb: number;
  files: PortalDocumentFile[];
}

export const portalApi = {
  workspace: () => api.get<{ me: PortalMe; settings: PortalSettings }>('/portal/workspace'),
  tasks: () => api.get<{ items: PortalTask[] }>('/portal/tasks'),
  proposeDates: (taskId: string, body: Record<string, unknown>) =>
    api.post<PortalProposal>(`/portal/tasks/${taskId}/date-proposals`, { body }),
  myProposals: () => api.get<{ items: PortalProposal[] }>('/portal/date-proposals'),
  related: () => api.get<{
    items: PortalRelatedItem[];
    match: { orders_checked: number; flagged: number; truncated: boolean } | null;
    ipc: { available: boolean; note: string };
  }>('/portal/related'),
  documents: (taskId: string) => api.get<{ items: PortalDocumentSlot[] }>(`/portal/tasks/${taskId}/documents`),
  upload: (taskId: string, slotId: string, file: File, replacesFileGroupId?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (replacesFileGroupId) form.append('replaces_file_group_id', replacesFileGroupId);
    return api.post<Record<string, unknown>>(`/portal/tasks/${taskId}/documents/${slotId}/files`, { body: form });
  },
  downloadLink: (fileId: string) =>
    api.post<{ path: string; expires_at: string }>(`/portal/documents/files/${fileId}/download-link`, { body: {} }),
  flushCheck: (actions: { id: string; kind: string; po_ref?: string | null }[]) =>
    api.post<{ results: { id: string; kind: string; allowed: boolean; reason: string | null }[] }>(
      '/portal/offline/flush-check', { body: { actions } }),
};

// DOM-33 internal administration: members, suspension, assignments, proposals.
export interface PortalMember { user_id: string; party_id: string; party_name: string;
  role: string; status: string; company_suspended: boolean; version: number }
export interface PortalAssignment { id: string; user_id: string; party_id?: string;
  task_id?: string | null; procurement_record_id?: string | null; state: string;
  valid_to?: string; display_name?: string; email?: string }
export interface AdminProposal extends PortalProposal { party_name?: string; task_code?: string;
  proposed_by_name?: string; forecast_date?: string | null }
export const usePortalMembers = (partyId: string) => useQuery({
  queryKey: ['portal-members', partyId], enabled: !!partyId, retry: false,
  queryFn: () => api.get<{ items: PortalMember[] }>('/portal/admin/members', { query: { party_id: partyId } })
    .then((r) => r.items) });
export function useSetPortalMember() {
  const qc = useQueryClient();
  return useMutation<PortalMember, ApiError, { user_id: string; party_id: string;
    role: 'member' | 'company_admin'; status: 'active' | 'suspended' }>({
    mutationFn: (body) => api.post('/portal/admin/members', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['portal-members'] }) });
}
export function useSetCompanySuspension() {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { party_id: string; suspended: boolean; reason?: string }>({
    mutationFn: ({ party_id, ...body }) => api.post(`/portal/admin/companies/${party_id}/suspension`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['portal-members'] }) });
}
export const usePortalAssignments = () => useQuery({ queryKey: ['portal-assignments'], retry: false,
  queryFn: () => api.get<{ items: PortalAssignment[] }>('/external-gateway/assignments').then((r) => r.items ?? []) });
export function useCreatePortalAssignment() {
  const qc = useQueryClient();
  return useMutation<PortalAssignment, ApiError, { user_id: string; task_id?: string;
    procurement_record_id?: string; days?: number; reason: string }>({
    mutationFn: (body) => api.post('/external-gateway/assignments', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['portal-assignments'] }) });
}
export function useLockPortalAssignment() {
  const qc = useQueryClient();
  return useMutation<PortalAssignment, ApiError, { id: string; close: boolean; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/external-gateway/assignments/${id}/lock`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['portal-assignments'] }) });
}
export const useAdminProposals = () => useQuery({ queryKey: ['portal-admin-proposals'], retry: false,
  queryFn: () => api.get<{ items: AdminProposal[] }>('/portal/admin/date-proposals', { query: { status: 'pending' } })
    .then((r) => r.items) });
export function useDecideProposal() {
  const qc = useQueryClient();
  return useMutation<AdminProposal, ApiError, { id: string; approve: boolean; note?: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/portal/admin/date-proposals/${id}/decide`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['portal-admin-proposals'] }) });
}
