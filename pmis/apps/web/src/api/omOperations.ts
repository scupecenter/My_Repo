import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";

/** O&M operations (999724, carrier 5/8) over corrective_work_orders. AI can_execute stays false. */
export interface OmTicket {
  id: string; source_ref: string; region_id: number; priority: "P1" | "P2" | "P3" | "P4";
  work_type: "fault" | "PM" | "CM" | "EM"; status: string; opened_at: string;
  assignee_user_id: string | null; work_order_record_id: string | null;
  sla: { response_due_at: string; resolution_due_at: string; paused_seconds: number;
         response_state: string; resolution_state: string; breached: boolean };
}
export interface OmPmPlan {
  id: string; code: string; name_en: string; job_title: string; interval_days: number;
  first_due_at: string; next_due_at: string; active: boolean;
}
export interface OmBoard {
  enabled: boolean; can_execute: false;
  tickets: OmTicket[]; pm_plans: OmPmPlan[];
  noc_events: { id: string; source_ref: string; severity: string; alarm_code: string | null; started_at: string; restored_at: string | null }[];
  oncall_shifts: { id: string; user_id: string | null; role: string; starts_at: string; ends_at: string; acknowledged_at: string | null }[];
  runbooks: { id: string; code: string; version: number; title_en: string }[];
  skills?: { id: string; user_id: string; kind: string; code: string; level: number }[];
}

export const useOmBoard = () =>
  useQuery({ queryKey: ["om-operations-board"], queryFn: () => api.get<OmBoard>("/om/operations/board") });

function useOmMutation<TBody>(fn: (body: TBody) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TBody>({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["om-operations-board"] }); },
  });
}

export const useOmFault = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/faults", { body }));
export const useOmTransition = () => useOmMutation<{ id: string; body: Record<string, unknown> }>(
  ({ id, body }) => api.post(`/om/operations/tickets/${id}/transition`, { body }));
export const useOmSlaSweep = () => useOmMutation<void>(
  () => api.post("/om/operations/sla/sweep", { body: {} }));
export const useOmPmPlan = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/pm-plans", { body }));
export const useOmPmGenerate = () => useOmMutation<string>(
  (id) => api.post(`/om/operations/pm-plans/${id}/generate`, { body: {} }));
export const useOmOncallAck = () => useOmMutation<string>(
  (id) => api.post(`/om/operations/oncall-shifts/${id}/ack`, { body: {} }));
export const useOmRunbook = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/runbooks", { body }));
export const useOmSkill = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/skills", { body }));
export const useOmOncall = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/oncall-shifts", { body }));
export const useOmNocEvent = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/noc-events", { body }));

/** Items 44/48/43/49/50 (999751/999752): OSS/telemetry/energy + permits/PTW/windows. */
export interface OmEnergyRow {
  site_id: string | null; asset_id: string | null;
  fuel_litres: number | null; energy_kwh: number | null;
  specific_consumption_l_per_kwh: number | null; readings: number;
}
export interface OmPermitsBoard {
  can_execute: false;
  settings: Record<string, { enabled?: boolean }>;
  obligations: { id: string; kind: string; site_id: string; valid_to: string | null; status: string; mandatory: boolean; gate?: { allowed: boolean; exception: boolean } }[];
  ptw: { id: string; site_id: string; status: string; requires_loto: boolean; ttl_expires_at: string | null; gate?: { allowed: boolean; reason?: string } }[];
  windows: { id: string; scope_kind: string; starts_at: string; ends_at: string; freeze: boolean; freeze_enabled?: boolean; status: string; gate?: { allowed: boolean; exception: boolean } }[];
}
export const useOmEnergySummary = () =>
  useQuery({ queryKey: ["om-energy-summary"],
    queryFn: () => api.get<{ can_execute: false; rows: OmEnergyRow[] }>("/om/operations/energy-summary") });
export const useOmPermitsBoard = () =>
  useQuery({ queryKey: ["om-permits-board"],
    queryFn: () => api.get<OmPermitsBoard>("/om/operations/permits-board") });
export const useOmOssAlarm = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/oss-alarms", { body }));
export const useOmTelemetryReading = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/telemetry-readings", { body }));
export const useOmTelemetryDegradationSweep = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/telemetry-degradation/sweep", { body }));
export const useOmPermit = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/permits", { body }));
export const useOmPtw = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/ptw", { body }));
export const useOmWindow = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/windows", { body }));
export const useOmDecommissionRefresh = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/decommission-refresh", { body }));

/** Entity deletion (full CRUD) over the same doors. */
export const useOmDeleteTicket = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/tickets/${id}`));
export const useOmDeletePmPlan = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/pm-plans/${id}`));
export const useOmDeleteNocEvent = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/noc-events/${id}`));
export const useOmDeleteOncall = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/oncall-shifts/${id}`));
export const useOmDeleteRunbook = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/runbooks/${id}`));
export const useOmDeletePermit = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/permits/${id}`));
export const useOmDeletePtw = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/ptw/${id}`));
export const useOmDeleteWindow = () => useOmMutation<string>(
  (id) => api.del(`/om/operations/windows/${id}`));

export interface OmAssetOption { id: string; label: string; asset_type: string | null }
export const useOmAssets = (siteId: string) =>
  useQuery({ queryKey: ["om-assets", siteId], enabled: !!siteId,
    queryFn: () => api.get<{ items: OmAssetOption[] }>(`/om/operations/assets?site_id=${encodeURIComponent(siteId)}`) });
