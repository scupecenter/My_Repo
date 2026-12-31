import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
type TowerNotifyChannel = "in_app" | "email" | "sms" | "whatsapp";
interface PredictiveSettings { enabled?: boolean; forecast_weeks: number; warn_slope_pct: number; critical_slope_pct: number;
  health_weights?: { spi: number; risk_exposure: number; overdue_responses: number; exceptions: number; freshness: number };
  control_tower?: { ack_sla_hours: number; escalation_sla_hours: number; max_escalation_level: number; notify_channels: TowerNotifyChannel[] } }
interface PredictiveState { forecast: { warning: string };
  health: { index: number | null; band: string; basis?: string; excluded_components?: string[];
    components: Array<{ key: string; score: number | null; weight: number; basis: string; available?: boolean }> } }
interface ControlTowerState { sla_breaches: number; escalation_due?: number;
  items: Array<{ id: string; title_en: string; title_ar?: string | null; owner: string | null; status: string; escalation_level: number; project_id: string | null;
    sla: { ack_due_at: string; ack_breached: boolean; sla_breached: boolean;
      escalation_due_at: string | null; escalation_breached: boolean; should_escalate: boolean;
      next_escalation_level: number; max_escalation_level: number;
      escalation_notify_channels: TowerNotifyChannel[]; age_hours: number } }> }
export const usePredictiveSettings = () => useQuery({ queryKey: ["pmoPredictiveSettings"], retry: false,
  queryFn: () => api.get<{ settings: PredictiveSettings; version: number }>("/settings/pmo-predictive") });
export const usePredictive = (enabled: boolean) => useQuery({ queryKey: ["pmoPredictive"], enabled, retry: false,
  queryFn: () => api.get<PredictiveState>("/pmo/risks/predictive") });
export const useControlTower = (enabled: boolean) => useQuery({ queryKey: ["pmoControlTower"], enabled, retry: false,
  queryFn: () => api.get<ControlTowerState>("/pmo/control-tower") });
export function usePredictiveSettingsSave() { const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { body: Record<string, unknown>; version: number }) =>
    api.put("/settings/pmo-predictive", { body: v.body, version: v.version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoPredictiveSettings"] }); void qc.invalidateQueries({ queryKey: ["pmoPredictive"] }); void qc.invalidateQueries({ queryKey: ["pmoControlTower"] }); } }); }
export function useTowerAct() { const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { id: string; action: string }) =>
    api.post(`/pmo/control-tower/${v.id}/${v.action}`, { body: { reason: `Control tower ${v.action} from the risk page` } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoControlTower"] }); } }); }
