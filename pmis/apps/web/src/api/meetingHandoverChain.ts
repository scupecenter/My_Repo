import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Gaps 4+5 (migration 999996): meeting actions to tasks + handover chain. */

export interface MeetingActionsSettings {
  enabled: boolean;
  create_task_on_confirm: boolean;
  create_task_on_manual_add: boolean;
  register_meetings_enabled: boolean;
  task_def_code: string | null;
  require_owner: boolean;
  require_due: boolean;
  default_due_days: number;
  missing_owner_policy: 'escalate' | 'block';
  missing_due_policy: 'default' | 'escalate' | 'block';
  missing_site_policy: 'escalate' | 'block';
  notify_owner: boolean;
  notify_organizer_on_escalation: boolean;
}

export interface HandoverChainSettings {
  enabled: boolean;
  generate_as_built_on_handover_approved: boolean;
  generate_warranty_on_as_built_approved: boolean;
  generate_lessons_on_warranty_approved: boolean;
  generate_lessons_on_dlp_close: boolean;
  require_handover_complete_before_warranty: boolean;
  handover_requires_om_acceptance: boolean;
  handover_requires_hoto: boolean;
  require_as_built_approved_before_warranty: boolean;
  require_lessons_before_dlp_close: boolean;
  lessons_must_be_approved: boolean;
  lessons_mandatory: boolean;
  block_on_open_critical_ncr: boolean;
  warranty_months: number;
  warranty_start_basis: 'PAC' | 'Install' | 'OnAir';
}

export interface ChainSettings {
  enabled: boolean;
  version: number;
  meeting_actions: MeetingActionsSettings;
  handover_chain: HandoverChainSettings;
  health?: { pending: number; dead: number; done: number };
}

const BASE = '/settings/automation-flows';

export const useChainSettings = () => useQuery({
  queryKey: ['meetingHandoverChain'],
  queryFn: () => api.get<ChainSettings>(`${BASE}/chain-settings`),
});

export const useSaveChainSettings = () => {
  const qc = useQueryClient();
  return useMutation<ChainSettings, ApiError, Omit<ChainSettings, 'version' | 'health'> & { reason: string }>({
    mutationFn: (body) => api.put<ChainSettings>(`${BASE}/chain-settings`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['meetingHandoverChain'] }),
  });
};

export const useChainDrain = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, void>({
    mutationFn: () => api.post<Record<string, unknown>>(`${BASE}/chain-drain`, { body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['meetingHandoverChain'] }),
  });
};
