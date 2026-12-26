import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";
import type { WorkspaceKey } from "@/lib/workspace";
export type OmFault = { id: string; [key: string]: unknown };

/**
 * O&M workspace client (migrations 999744-999746; #4478/#4479 folded into
 * #4476). One GET /dashboard/om-workspace union read, both lifecycle doors,
 * escalation, QR check-in, settings, switcher over member projects, Site
 * Hub aggregate, mobile delta/acks, internal sharing and readiness gates.
 * Off by default; Ask can_execute is hard false.
 */
export type OmWorkspace = components["schemas"]["OmWorkspace"];
export type OmLifecycleSite = components["schemas"]["OmLifecycleSite"];
export type OmStage = OmLifecycleSite["stage"];
export type OmLifecycleTransitionInput = components["schemas"]["OmLifecycleTransitionInput"];
export type OmLifecycleTransition = components["schemas"]["OmLifecycleTransition"];

/** The union dashboard read: the typed OmWorkspace plus the 999749 fields. */
export interface OmWorkspaceView extends Omit<OmWorkspace, 'settings_list' | 'cfg' | 'dashboard' | 'role_default_workspace'> {
  role_default_workspace: WorkspaceKey;
  settings_list: { key: string; screen: string | null; enabled?: boolean; value?: unknown }[];
  cfg: Record<string, unknown>;
  dashboard: OmWorkspace["dashboard"] & {
    stage_counts: Record<string, number>;
    site_hub_route: string;
    mobile_route: string;
    qr_route: string;
    share_via_existing_share_links: boolean;
    customer_links_enabled: boolean;
  };
}

/** The eight O&M lifecycle stages in order (999744/999746/999749). */
export const OM_STAGES: OmStage[] = [
  "IN_EXECUTION",
  "READINESS",
  "PAC",
  "HYPERCARE_DLP",
  "FAULT",
  "CUSTOMER_SITE",
  "FAC",
  "RETENTION",
];

export function nextOmStage(stage: OmStage): OmStage | null {
  const i = OM_STAGES.indexOf(stage);
  return i >= 0 && i < OM_STAGES.length - 1 ? (OM_STAGES[i + 1] ?? null) : null;
}

/** GET /dashboard/om-workspace: the O&M dashboard inside the Dashboard engine. */
export const useOmWorkspace = (enabled = true) =>
  useQuery({
    queryKey: ["omWorkspace"],
    queryFn: ({ signal }) => api.get<OmWorkspaceView>("/dashboard/om-workspace", { signal }),
    enabled,
    staleTime: 60_000,
    retry: false,
  });

/** POST one lifecycle step (999746 door); the server re-checks module, region, sequence and gates. */
export function useOmLifecycleTransition() {
  const qc = useQueryClient();
  return useMutation<OmLifecycleTransition, ApiError, { siteId: string; body: OmLifecycleTransitionInput }>({
    mutationFn: ({ siteId, body }) =>
      api.post<OmLifecycleTransition>(`/dashboard/om-workspace/sites/${siteId}/lifecycle`, { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["omWorkspace"] });
    },
  });
}

export interface OmTransitionInput {
  site_id: string;
  to_stage: string;
  reason: string;
  payload?: Record<string, unknown>;
}

/** POST one lifecycle step (999749 door). */
export const useOmTransition = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, OmTransitionInput>({
    mutationFn: (b) => api.post<Record<string, unknown>>("/dashboard/om-workspace/transition", { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["omWorkspace"] }),
  });
};

export interface OmCheckinInput {
  site_id: string;
  qr_token_ref?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  source?: "web" | "mobile" | "offline";
  work_ref?: string | null;
}

export const useOmCheckin = () =>
  useMutation<Record<string, unknown>, ApiError, OmCheckinInput>({
    mutationFn: (b) => api.post<Record<string, unknown>>("/dashboard/om-workspace/checkin", { body: b }),
  });

export interface OmEscalateInput {
  site_id: string;
  direction: "out" | "in";
  committee_id?: string | null;
  reason: string;
  payload?: Record<string, unknown>;
}

export const useOmEscalate = () =>
  useMutation<Record<string, unknown>, ApiError, OmEscalateInput>({
    mutationFn: (b) => api.post<Record<string, unknown>>("/dashboard/om-workspace/escalate", { body: b }),
  });

/** O&M workspace (999744, folded from #4479): switcher, Site Hub, mobile, sharing, readiness. */
export interface OmWorkspaceProject {
  project_id: string; code: string; name_en: string; name_ar: string | null;
  is_default: boolean; open_faults: number;
}
export interface OmSiteHub {
  project_id: string; site_id: string; site_code: string;
  open_faults: OmFault[];
  fac: { id: string; status: string } | null;
  custody: { custody_kind: string; from_holder: string; to_holder: string; created_at: string }[];
  readiness: { id: string; status: string; hypercare_until: string | null } | null;
  qr_label: { label_id: string; status: string; generation: number; scan_count: number } | null;
  latest_metrics: Record<string, unknown> | null;
  ai_can_execute: false;
}
export interface OmReadinessGate {
  id: string; project_id: string; site_id: string | null;
  gate_kind: 'operational_readiness' | 'go_no_go' | 'hypercare';
  status: 'draft' | 'go' | 'no_go' | 'in_hypercare' | 'exited';
  checklist: { key: string; label: string; passed: boolean }[];
  hypercare_until: string | null; ai_can_execute: false; version: number;
}
export interface OmShare {
  id: string; project_id: string; resource_kind: string; resource_id: string;
  shared_with: string; permission: 'view'; expires_at: string; ai_can_execute: false;
}

export function useOmWorkspaces() {
  return useQuery({
    queryKey: ['om-workspaces'],
    queryFn: () => api.get<{ items: OmWorkspaceProject[]; ai_can_execute: false }>('/om/workspaces'),
  });
}

export function useOmWorkspaceSwitch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) =>
      api.post<{ items: OmWorkspaceProject[] }>('/om/workspaces', { body: { project_id: projectId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-workspaces'] }),
  });
}

export function useOmSiteHub(projectId: string | null, siteId: string | null) {
  return useQuery({
    queryKey: ['om-site-hub', projectId, siteId],
    enabled: !!projectId && !!siteId,
    queryFn: () => api.get<OmSiteHub>('/om/site-hub', {
      query: { project_id: projectId ?? '', site_id: siteId ?? '' },
    }),
  });
}

export function useOmMobileDelta(projectId: string | null, deviceRef: string) {
  return useQuery({
    queryKey: ['om-mobile-delta', projectId, deviceRef],
    enabled: !!projectId,
    queryFn: () => api.get<{ events: unknown[]; ai_can_execute: false }>('/om/mobile-delta', {
      query: { project_id: projectId ?? '', device_ref: deviceRef },
    }),
  });
}

export function useOmMobileAck() {
  return useMutation({
    mutationFn: (input: { project_id: string; device_ref: string; acked_until: string }) =>
      api.post('/om/mobile-acks', { body: input }),
  });
}

export function useOmShares(projectId: string | null) {
  return useQuery({
    queryKey: ['om-shares', projectId],
    enabled: !!projectId,
    queryFn: () => api.get<{ items: OmShare[] }>('/om/shares', {
      query: { project_id: projectId ?? '' },
    }),
  });
}

export function useOmShareCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      project_id: string; resource_kind: string; resource_id: string;
      shared_with: string; days?: number;
    }) => api.post<OmShare>('/om/shares', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-shares'] }),
  });
}

export function useOmReadinessCreate() {
  return useMutation({
    mutationFn: (input: {
      project_id: string; site_id?: string | null; contractor_record_id?: string | null;
      custody_holder_id?: string | null;
      gate_kind?: OmReadinessGate['gate_kind'];
      checklist: OmReadinessGate['checklist'];
    }) => api.post<OmReadinessGate>('/om/readiness-gates', { body: input }),
  });
}

export function useOmReadinessDecide() {
  return useMutation({
    mutationFn: (input: {
      id: string;
      action: 'go' | 'no_go' | 'start_hypercare' | 'exit_hypercare';
      reason?: string | null;
    }) => api.patch<OmReadinessGate>(`/om/readiness-gates/${input.id}`, {
      body: { action: input.action, reason: input.reason ?? null },
    }),
  });
}
