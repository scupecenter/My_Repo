import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { OmFault } from './omOperations';

/** O&M workspace (999744, PR8): switcher, Site Hub, mobile, sharing, readiness. */
export interface OmWorkspace {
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
    queryFn: () => api.get<{ items: OmWorkspace[]; ai_can_execute: false }>('/om/workspaces'),
  });
}

export function useOmWorkspaceSwitch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) =>
      api.post<{ items: OmWorkspace[] }>('/om/workspaces', { body: { project_id: projectId } }),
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
