import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Methodology linkage/automation (202612302015) client: ceremonies over
 * Connect meetings, human-confirmed outputs, PAC/DLP/FAC handover batches
 * with custody transfers, and the live methodology-aware report. */
interface CeremonyLink {
  id: string; project_id: string; meeting_id: string; ceremony_kind: string;
  methodology: string; sprint_id: string | null; release_id: string | null;
  gate_code: string | null; status: string; version: number;
  meeting_title: string; starts_at: string; ends_at: string; meeting_status: string;
}
interface CeremonyOutput {
  id: string; ceremony_link_id: string; project_id: string; output_kind: string;
  title: string; body: string; owner_id: string; due_at: string;
  status: 'proposed' | 'confirmed' | 'converted' | 'rejected';
  confirmed_by: string | null; converted_kind: string | null;
  converted_id: string | null; converted_ref: string | null;
  owner_absent: boolean; delegate_user_id: string | null; version: number;
}
interface HandoverBatch {
  id: string; project_id: string; release_id: string | null; site_id: string | null;
  batch_code: string; acceptance_stage: 'pac' | 'dlp' | 'fac'; status: string;
  owner_id: string; due_at: string; om_workflow_ref: string | null;
  governance_decision_ref: string | null; handed_over_at: string | null;
  custody_total: number; custody_accepted: number; version: number;
}
interface CustodyTransfer {
  id: string; handover_batch_id: string; from_user_id: string; to_user_id: string;
  asset_ref: string; status: string; accepted_by: string | null; version: number;
}
interface ProjectLinkage {
  project_id: string; delivery_methodology: string;
  config: Record<string, unknown>;
  governance: { ccb_mode: string | null; project_board_id: string | null;
    effective_ccb_board_id: string | null; fallback_authority: string | null;
    programme_id: string | null; portfolio_id: string | null };
  ai: { provider: 'local'; can_execute: false; human_in_the_loop: true; air_gapped_safe: true };
  ceremonies: CeremonyLink[]; outputs: CeremonyOutput[];
  handover_batches: HandoverBatch[]; custody_transfers: CustodyTransfer[];
  decisions_unified: Record<string, unknown>[];
}
export interface LinkageReportRow {
  delivery_methodology: string; projects: number; open_items: number;
  done_items: number; blocked_items: number; active_sprints: number;
  handed_over_releases: number; ceremonies: number; outputs_proposed: number;
  outputs_converted: number; handover_open: number; handover_done: number;
}
interface LinkageReport {
  generated_at: string; total_projects: number; counted_projects: number;
  double_counted: number; by_methodology: LinkageReportRow[];
  unassigned_projects: number;
  ai: { provider: 'local'; can_execute: false; human_in_the_loop: true; air_gapped_safe: true };
}

const linkageKeys = {
  project: (id: string) => ['methodology-linkage', id] as const,
  report: (id: string) => ['methodology-linkage-report', id] as const,
  settings: ['methodology-linkage-settings'] as const,
};

export interface LinkageSettings {
  enabled: boolean; aging_hours: number; sprint_warn_days: number;
  gate_warn_days: number; notify_wip: boolean; notify_aging: boolean;
  notify_sprint: boolean; notify_gate: boolean; notify_handover: boolean;
  version: number;
}
export function useLinkageSettings() {
  return useQuery({ queryKey: linkageKeys.settings,
    queryFn: () => api.get<LinkageSettings>('/settings/methodology-linkage') });
}
export function useSaveLinkageSettings() {
  const qc = useQueryClient();
  return useMutation<LinkageSettings, ApiError,
    { version: number; reason: string; body: Omit<LinkageSettings, 'version'> }>({
    mutationFn: ({ version, reason, body }) => api.put<LinkageSettings>(
      '/settings/methodology-linkage', { version, body: { ...body, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: linkageKeys.settings }); },
  });
}

export function useProjectLinkage(projectId: string, enabled: boolean) {
  return useQuery({ queryKey: linkageKeys.project(projectId), enabled,
    queryFn: () => api.get<ProjectLinkage>(`/projects/${projectId}/methodology/linkage`) });
}
export function useLinkageReport(projectId: string, enabled: boolean) {
  return useQuery({ queryKey: linkageKeys.report(projectId), enabled,
    queryFn: () => api.get<LinkageReport>('/methodology/linkage-report',
      { query: { project_id: projectId } }) });
}

function useLinkageMutation<TVars>(projectId: string,
  fn: (vars: TVars) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TVars>({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: linkageKeys.project(projectId) });
      void qc.invalidateQueries({ queryKey: linkageKeys.report(projectId) });
    },
  });
}

export function useConfirmOutput(projectId: string) {
  return useLinkageMutation<{ output: CeremonyOutput; reason: string }>(projectId,
    ({ output, reason }) => api.post(
      `/projects/${projectId}/methodology/outputs/${output.id}/confirm`,
      { version: output.version, body: { human_confirmed: true, reason } }));
}
export function useConvertOutput(projectId: string) {
  return useLinkageMutation<{ output: CeremonyOutput; reason: string }>(projectId,
    ({ output, reason }) => api.post(
      `/projects/${projectId}/methodology/outputs/${output.id}/convert`,
      { version: output.version, body: { reason } }));
}
export function useHandOverBatch(projectId: string) {
  return useLinkageMutation<{ batch: HandoverBatch; reason: string }>(projectId,
    ({ batch, reason }) => api.put(
      `/projects/${projectId}/methodology/handover-batches/${batch.id}`,
      { version: batch.version, body: { status: 'handed_over', reason } }));
}
export function useAcceptCustody(projectId: string) {
  return useLinkageMutation<{ custody: CustodyTransfer; reason: string }>(projectId,
    ({ custody, reason }) => api.post(
      `/projects/${projectId}/methodology/custody/${custody.id}/accept`,
      { version: custody.version, body: { human_confirmed: true, reason } }));
}

/** DOM-36 creation doors: the panel could confirm/convert/hand over/accept
 * but nothing created ceremonies, outputs, batches or custody rows. */
export function useLinkCeremony(projectId: string) {
  return useLinkageMutation<{ meeting_id: string; ceremony_kind: string;
    sprint_id?: string | null; release_id?: string | null; reason: string }>(projectId,
    (body) => api.post(`/projects/${projectId}/methodology/ceremonies`, { body }));
}
export function useProposeOutput(projectId: string) {
  return useLinkageMutation<{ link_id: string; output_kind: string; title: string;
    owner_id: string; due_at: string; reason: string }>(projectId,
    ({ link_id, ...body }) => api.post(
      `/projects/${projectId}/methodology/ceremonies/${link_id}/outputs`, { body }));
}
export function useCreateHandoverBatch(projectId: string) {
  return useLinkageMutation<{ batch_code: string; acceptance_stage: string;
    release_id?: string | null; site_id?: string | null;
    owner_id: string; due_at: string; reason: string }>(projectId,
    (body) => api.post(`/projects/${projectId}/methodology/handover-batches`, { body }));
}
export function useCreateCustody(projectId: string) {
  return useLinkageMutation<{ batch_id: string; from_user_id: string;
    to_user_id: string; asset_ref: string; reason: string }>(projectId,
    ({ batch_id, ...body }) => api.post(
      `/projects/${projectId}/methodology/handover-batches/${batch_id}/custody`, { body }));
}
