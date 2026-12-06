import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface AutomationHealth {
  outbound_enabled: boolean;
  gate_event_enabled: boolean;
  channels: { email: boolean; push: boolean };
  outbound: Record<string, number>;
  mail: Record<string, number>;
  push_subscriptions: number;
  push_claimed: number;
  push_failing: number;
  audit_fallback_pending: number;
  jobs: { code: string; is_active: boolean }[];
}
export interface AuditFallback { pending: number; items: { id: number; action: string; entity_type: string; entity_id: string | null; error: string | null; created_at: string }[] }

export const useAutomationHealth = () => useQuery({ queryKey: ['automationHealth'], queryFn: () => api.get<AutomationHealth>('/settings/automation/health') });
export const useAuditFallback = () => useQuery({ queryKey: ['auditFallback'], queryFn: () => api.get<AuditFallback>('/settings/automation/audit-fallback') });

function useAutomationMutation<T>(fn: (body: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['automationHealth'] }); void qc.invalidateQueries({ queryKey: ['auditFallback'] }); } });
}
export const useSetAutomationChannels = () => useAutomationMutation<{ email: boolean; push: boolean; reason: string }>((body) => api.put('/settings/automation/channels', { body }));
export const useDeliveryRetry = () => useAutomationMutation<{ kind: string; id: string; reason: string }>((body) => api.post('/settings/automation/delivery-retry', { body }));
export const useReplayAuditFallback = () => useAutomationMutation<{ id: number; reason: string }>(({ id, reason }) => api.post(`/settings/automation/audit-fallback/${id}/replay`, { body: { reason } }));
