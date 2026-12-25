import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** O&M operations (999741, PR5): PM/CM/EM faults, dispatch and SLA. Off by default. */
export type OmKind = 'PM' | 'CM' | 'EM';
export type OmDomain = 'site_hub' | 'grid_power' | 'optical_fiber' | 'other';
export type OmStatus =
  | 'reported' | 'assigned' | 'dispatched' | 'in_progress' | 'restored' | 'closed' | 'cancelled';
export type OmAction = 'assign' | 'dispatch' | 'start' | 'restore' | 'close' | 'cancel';

export interface OmFault {
  id: string;
  project_id: string;
  site_id: string | null;
  contractor_record_id: string | null;
  custody_holder_id: string | null;
  kind: OmKind;
  domain: OmDomain;
  severity: 'critical' | 'major' | 'minor';
  status: OmStatus;
  title: string;
  description: string | null;
  asset_ref: string | null;
  reported_at: string;
  assigned_to: string | null;
  dispatched_at: string | null;
  restored_at: string | null;
  closed_at: string | null;
  sla_response_due: string;
  sla_restore_due: string;
  sla_response_breached: boolean;
  sla_restore_breached: boolean;
  ai_can_execute: false;
  version: number;
}

export interface OmOperationsSettings {
  version: number;
  enabled: boolean;
  sla_hours: Record<OmKind, { response: number; restore: number }>;
  dispatch: { auto_assign: boolean; require_custody_scope: boolean };
  ai: { can_execute: false };
  platform_scope: string[];
}

export function useOmFaults(projectId: string | null, status?: OmStatus) {
  return useQuery({
    queryKey: ['om-faults', projectId, status ?? null],
    enabled: !!projectId,
    queryFn: () => api.get<{ items: OmFault[] }>('/om/faults', {
      query: { project_id: projectId ?? '', ...(status ? { status } : {}) },
    }),
  });
}

export function useOmFaultCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      project_id: string; site_id?: string | null; contractor_record_id?: string | null;
      custody_holder_id?: string | null; kind: OmKind; domain: OmDomain;
      severity?: OmFault['severity']; title: string; description?: string | null;
      asset_ref?: string | null;
    }) => api.post<OmFault>('/om/faults', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-faults'] }),
  });
}

export function useOmFaultTransition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string; action: OmAction; contractor_record_id?: string | null;
      custody_holder_id?: string | null; assigned_to?: string | null; note?: string | null;
    }) => {
      const { id, ...body } = input;
      return api.patch<OmFault>(`/om/faults/${id}`, { body });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-faults'] }),
  });
}
